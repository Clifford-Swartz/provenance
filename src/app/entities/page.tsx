import type { Metadata } from "next";
import { EntitiesBrowser } from "@/components/EntitiesBrowser";

export const metadata: Metadata = { title: "Entities" };

export default function EntitiesPage() {
  return <EntitiesBrowser />;
}
