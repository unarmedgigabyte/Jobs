import { handleAcceptPendingTailoredCv } from "@/lib/pending-tailored-cv-handler";

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const { id } = await context.params;
  return handleAcceptPendingTailoredCv(request, id);
}
