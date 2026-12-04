"use client";
import { use } from "react";
import { EdgeBuilder } from "@/components/EdgeBuilder";
export default function EditEdge({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  return <EdgeBuilder id={id} key={id} />;
}
