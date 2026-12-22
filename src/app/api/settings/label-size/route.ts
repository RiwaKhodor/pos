import { NextResponse } from "next/server";
import { authErrorResponse, requireAuth, requireRole } from "@/lib/auth";
import { Role } from "@/lib/roles";
import { parseLabelSize, readLabelSize, writeLabelSize } from "@/lib/label-size";

export async function GET() {
  try {
    await requireAuth();
    return NextResponse.json({ labelSize: readLabelSize() });
  } catch (error) {
    return authErrorResponse(error);
  }
}

export async function PUT(request: Request) {
  try {
    await requireRole(Role.OWNER);
    const parsed = parseLabelSize(await request.json());
    if (typeof parsed === "string") {
      return NextResponse.json({ error: parsed }, { status: 400 });
    }
    writeLabelSize(parsed);
    return NextResponse.json({ labelSize: parsed });
  } catch (error) {
    return authErrorResponse(error);
  }
}
