import { db } from "@/lib/db";

export async function DELETE(req: Request) {
  const { id } = await req.json();
  await db.project.delete({ where: { id } });
  return Response.json({ ok: true });
}
