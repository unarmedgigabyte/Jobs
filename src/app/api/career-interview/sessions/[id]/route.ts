import {
  handleDeleteCareerInterviewSession,
  handleGetCareerInterviewSession,
  handleUpdateCareerInterviewSession,
} from "@/lib/career-interview-handler";

interface RouteContext {
  params: Promise<{ id: string }>;
}

export async function GET(request: Request, context: RouteContext) {
  const { id } = await context.params;
  return handleGetCareerInterviewSession(request, id);
}

export async function PATCH(request: Request, context: RouteContext) {
  const { id } = await context.params;
  return handleUpdateCareerInterviewSession(request, id);
}

export async function DELETE(request: Request, context: RouteContext) {
  const { id } = await context.params;
  return handleDeleteCareerInterviewSession(request, id);
}
