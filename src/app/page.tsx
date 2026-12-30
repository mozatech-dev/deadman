import "@/styles/landing.css";
import { Landing } from "@/components/landing/Landing";
import { landingData } from "@/components/landing/data";

export default function Page() {
  return <Landing data={landingData()} />;
}
