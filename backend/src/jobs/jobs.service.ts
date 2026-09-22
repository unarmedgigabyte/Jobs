import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma.service';
import { Queue } from 'bullmq';
import { JobPosting } from '@prisma/client';

const AEROSPACE_KEYWORDS = [
  'aerospace', 'aeronautical', 'aviation', 'aircraft', 'flight',
  'aerostructures', 'avionics', 'propulsion', 'mro', 'maintenance',
  'manufacturing', 'assembly', 'tooling', 'composites', 'materials',
  'mechanical', 'quality', 'reliability', 'certification', 'production',
  'processes', 'engineering', 'design', 'operations', 'flight test'
];

@Injectable()
export class JobsService {
  private discoveryQueue: Queue;

  constructor(private prisma: PrismaService) {
    // BullMQ queue for discovery jobs
    this.discoveryQueue = new Queue('job-discovery', {
      connection: {
        host: process.env.REDIS_HOST || 'localhost',
        port: parseInt(process.env.REDIS_PORT || '6379', 10),
      },
    });
  }

  async getJobs(filters: {
    location?: string;
    title?: string;
    limit: number;
  }): Promise<JobPosting[]> {
    const where: any = {};

    if (filters.location) {
      where.location = { contains: filters.location, mode: 'insensitive' };
    }

    if (filters.title) {
      where.title = { contains: filters.title, mode: 'insensitive' };
    }

    return this.prisma.jobPosting.findMany({
      where,
      take: filters.limit,
      orderBy: { postedAt: 'desc' },
    });
  }

  async triggerDiscovery(): Promise<{ jobId: string; status: string }> {
    const job = await this.discoveryQueue.add('discover-jobs', {
      timestamp: new Date().toISOString(),
    });

    return {
      jobId: job.id!,
      status: 'queued',
    };
  }

  /**
   * Classify job as aerospace-related based on keyword matching.
   * Simple first pass - LLM refinement can be added later.
   */
  isAerospace(title: string, description?: string): boolean {
    const text = `${title} ${description || ''}`.toLowerCase();
    return AEROSPACE_KEYWORDS.some(kw => text.includes(kw));
  }

  /**
   * Store jobs with aerospace classification
   */
  async storeJobs(jobs: Array<{
    id: string;
    title: string;
    company: string;
    location: string;
    country?: string;
    remote?: boolean;
    source: string;
    sourceUrl: string;
    postedAt: string;
    rawText: string;
  }>): Promise<number> {
    let stored = 0;

    for (const job of jobs) {
      // Skip non-aerospace jobs
      if (!this.isAerospace(job.title, job.rawText)) {
        continue;
      }

      // Deduplicate by sourceUrl
      const existing = await this.prisma.jobPosting.findFirst({
        where: { sourceUrl: job.sourceUrl },
      });

      if (existing) {
        continue;
      }

      await this.prisma.jobPosting.create({
        data: {
          id: job.id,
          title: job.title,
          company: job.company,
          location: job.location,
          country: job.country || 'Mexico',
          remote: job.remote || false,
          employmentType: null,
          requiresCitizenship: [],
          requiredSkills: [],
          source: job.source,
          sourceUrl: job.sourceUrl,
          postedAt: new Date(job.postedAt),
          rawText: job.rawText,
        },
      });

      stored++;
    }

    return stored;
  }
}
