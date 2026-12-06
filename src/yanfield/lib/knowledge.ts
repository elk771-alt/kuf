import type { ID } from "@/lib/types";

/** 知识库词条（客户端与服务端共用的纯类型）。 */
export interface KnowledgeEntry {
  id: ID;
  title: string;
  body: string;
  tags: string[];
  source: string;
  createdAt: string;
  updatedAt: string;
}
