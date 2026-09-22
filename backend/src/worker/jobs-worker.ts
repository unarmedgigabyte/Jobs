import { Worker } from 'bullmq';
import { PrismaClient } from '@prisma/client';
import { COMPANY_REGISTRY } from '../../src/lib/discovery/company-registry';
import { greenhouseAdapter } from '../../src/lib/discovery/adapters/greenhouse';
import { leverAdapter } from '../../src/lib/discovery/adapters/lever';
import { workdayAdapter } from '../../src/lib/discovery/adapters/workday';
import { safranDrupalAdapter } from '../../src/lib/discovery/adapters/safran-drupal';
import { runDiscoveryFilter } from '../../src/lib/discovery/filters';
import type { AtsAdapter, RawJob } from '../../src/lib/discovery/types';

const prisma = new PrismaClient();

const ADAPTERS: Record<string, AtsAdapter> = {
  greenhouse: greenhouseAdapter,
  lever: leverAdapter,
  workday: workdayAdapter,
  'safran-drupal': safranDrupalAdapter,
};

const AEROSPACE_KEYWORDS = [
  'aerospace', 'aeronautical', 'aviation', 'aircraft', 'flight',
  'aerostructures', 'avionics', 'propulsion', 'mro', 'maintenance',
  'manufacturing', 'assembly', 'tooling', 'composites', 'materials',
  'mechanical', 'quality', 'reliability', 'certification', 'production',
  'processes', 'engineering', 'design', 'operations', 'flight test'
];

function isAerospace(title: string, content?: string | null): boolean {
  const text = `${title} ${content || ''}`.toLowerCase();
  return AEROSPACE_KEYWORDS.some(kw => text.includes(kw));
}

async function processDiscovery() {
  console.log(`[Worker] Fetching from ${COMPANY_REGISTRY.length} companies...`);

  const allJobs: RawJob[] = [];

  for (const entry of COMPANY_REGISTRY) {
    const adapter = ADAPTERS[entry.adapter];
    try {
      const result = await adapter.fetchJobs(entry);
      if (result.status === 'ok') {
        allJobs.push(...result.jobs);
        console.log(`[Worker] ${entry.company}: ${result.jobs.length} jobs`);
      } else {
        console.warn(`[Worker] ${entry.company}: ${result.status}`);
      }
    } catch (err) {
      console.error(`[Worker] ${entry.company} failed:`, err);
    }
  }

  console.log(`[Worker] Total fetched: ${allJobs.length}`);

  // Filter for Mexico
  const { survivors } = runDiscoveryFilter(allJobs, {
    locationSubstring: 'mexico',
    requireEntryLevelSignal: false, // Don't filter by experience initially
  });

  console.log(`[Worker] Mexico jobs: ${survivors.length}`);

  // Filter for aerospace + store
  let stored = 0;
  for (const job of survivors) {
    if (!isAerospace(job.title, job.content)) {
      continue;
    }

    // Dedupe by URL
    const existing = await prisma.jobPosting.findFirst({
      where: { sourceUrl: job.url },
    });

    if (existing) {
      continue;
    }

    try {
      await prisma.jobPosting.create({
        data: {
          id: `${job.company.toLowerCase().replace(/\s+/g, '-')}_${job.id}`,
          title: job.title,
          company: job.company,
          location: job.location || 'Mexico',
          country: 'Mexico',
          remote: (job.location || '').toLowerCase().includes('remote'),
          source: job.company.toLowerCase(),
          sourceUrl: job.url,
          postedAt: job.postedAt ? new Date(job.postedAt) : new Date(),
          rawText: job.content || job.title,
          employmentType: null,
          requiresCitizenship: [],
          requiredSkills: [],
        },
      });
      stored++;
    } catch (err) {
      console.error(`[Worker] Failed to store ${job.url}:`, err);
    }
  }

  console.log(`[Worker] Stored ${stored} aerospace jobs`);
  return { total: allJobs.length, mexico: survivors.length, stored };
}

// Worker setup
const worker = new Worker(
  'job-discovery',
  async (job) => {
    console.log(`[Worker] Starting discovery job ${job.id}`);
    const result = await processDiscovery();
    return result;
  },
  {
    connection: {
      host: process.env.REDIS_HOST || 'localhost',
      port: parseInt(process.env.REDIS_PORT || '6379', 10),
    },
  }
);

worker.on('completed', (job) => {
  console.log(`[Worker] Job ${job.id} completed:`, job.returnvalue);
});

worker.on('failed', (job, err) => {
  console.error(`[Worker] Job ${job?.id} failed:`, err);
});

console.log('[Worker] Job discovery worker started');
