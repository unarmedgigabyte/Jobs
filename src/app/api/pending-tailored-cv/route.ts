import { handleGetPendingTailoredCv } from "@/lib/pending-tailored-cv-handler";

export async function GET(request: Request) {
  return handleGetPendingTailoredCv(request);
}
