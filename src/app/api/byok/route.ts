import { NextRequest } from "next/server";
import {
  handleDeleteByok,
  handleGetByok,
  handleSaveByok,
} from "@/lib/llm/byok-handler";

export async function GET(request: NextRequest) {
  return handleGetByok(request);
}

export async function PUT(request: NextRequest) {
  return handleSaveByok(request);
}

export async function POST(request: NextRequest) {
  return handleSaveByok(request);
}

export async function DELETE(request: NextRequest) {
  return handleDeleteByok(request);
}
