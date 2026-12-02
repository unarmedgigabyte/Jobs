import { handleCareerInterviewTurn } from "@/lib/career-interview-handler";

interface RouteContext {
  params: Promise<{ id: string }>;
}

export async function POST(request: Request, context: RouteContext) {
  const { id } = await context.params;
  return handleCareerInterviewTurn(request, id);
}
