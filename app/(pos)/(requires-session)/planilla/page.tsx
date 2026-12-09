import { getServerSession } from "next-auth";
import { redirect } from "next/navigation";
import { authOptions } from "@/lib/auth";
import { PlanillaView } from "@/components/planilla/PlanillaView";

export const dynamic = "force-dynamic";

export default async function PlanillaPage() {
  const session = await getServerSession(authOptions);
  if (!session) redirect("/login");
  if (session.user.role !== "ADMIN") redirect("/pos");

  return <PlanillaView />;
}
