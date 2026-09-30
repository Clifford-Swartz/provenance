import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { EntityView } from "@/components/EntityView";
import { getEntity, getEntityAddresses } from "@/lib/labels";

export async function generateMetadata(props: PageProps<"/entity/[slug]">): Promise<Metadata> {
  await connection();
  const entity = getEntity((await props.params).slug);
  return { title: entity?.name ?? "Entity not found" };
}

export default async function EntityPage(props: PageProps<"/entity/[slug]">) {
  await connection();
  const { slug } = await props.params;
  const entity = getEntity(slug);
  if (!entity) notFound();
  return <EntityView key={slug} entity={entity} addresses={getEntityAddresses(slug)} />;
}
