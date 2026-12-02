import {
  handleCreateCareerInterviewSession,
  handleListCareerInterviewSessions,
} from "@/lib/career-interview-handler";

export async function GET(request: Request) {
  return handleListCareerInterviewSessions(request);
}

export async function POST(request: Request) {
  return handleCreateCareerInterviewSession(request);
}
