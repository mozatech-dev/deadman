import type { Metadata } from "next";
import "@/styles/mission.css";
import { MissionRoom } from "@/components/mission/MissionRoom";

export const metadata: Metadata = { title: "Mission room" };

export default function Page() {
  return <MissionRoom />;
}
