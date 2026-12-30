import type { Metadata, Viewport } from "next";
import "@fontsource-variable/archivo/wdth.css";
import "@fontsource-variable/spline-sans-mono";
import "@/styles/base.css";
import { Transition } from "@/components/Transition";

export const metadata: Metadata = {
  title: { default: "DEADMAN: the kill switch that proves why it fired", template: "%s | DEADMAN" },
  description:
    "DEADMAN checks every tool call an AI agent makes, stops the harmful ones, recovers the workflow and signs a receipt you can verify.",
};

export const viewport: Viewport = { themeColor: "#c4d6cb", width: "device-width", initialScale: 1 };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>
        <Transition>{children}</Transition>
      </body>
    </html>
  );
}
