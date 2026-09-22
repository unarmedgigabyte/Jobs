import { PrismaClient } from "@prisma/client";

async function main() {
  const url = process.env.DATABASE_URL;
  if (!url) {
    console.error("❌ ERROR: DATABASE_URL is not set in environment or .env file.");
    process.exit(1);
  }

  console.log("Connecting to database via Prisma...");
  const prisma = new PrismaClient();

  try {
    // 1. Basic connection query
    const result = await prisma.$queryRaw<Array<{ now: Date }>>`SELECT NOW() as now;`;
    console.log("✅ Database connection successful! Server time:", result[0]?.now);

    // 2. Check pgvector extension
    const ext = await prisma.$queryRaw<Array<{ extname: string }>>`
      SELECT extname FROM pg_extension WHERE extname = 'vector';
    `;
    if (ext.length > 0) {
      console.log("✅ pgvector extension is ENABLED.");
    } else {
      console.warn("⚠️  WARNING: pgvector extension is NOT enabled. Run: CREATE EXTENSION IF NOT EXISTS vector;");
    }

    // 3. Count records across core models
    const userCount = await prisma.user.count().catch(() => null);
    const jobCount = await prisma.jobPosting.count().catch(() => null);

    if (userCount !== null && jobCount !== null) {
      console.log(`✅ Tables migrated successfully! (Users: ${userCount}, JobPostings: ${jobCount})`);
    } else {
      console.log("ℹ️  Tables not yet migrated. Run 'npx prisma db push' to apply schema.");
    }

    console.log("\n🎉 Database is ready for NEEDJOB application!");
  } catch (error) {
    console.error("❌ Failed to query database:", error);
    process.exit(1);
  } finally {
    await prisma.$disconnect();
  }
}

main();
