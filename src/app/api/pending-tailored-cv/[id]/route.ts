import { handleDismissPendingTailoredCv } from "@/lib/pending-tailored-cv-handler";

export async function DELETE(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const { id } = await context.params;
  return handleDismissPendingTailoredCv(request, id);
}
