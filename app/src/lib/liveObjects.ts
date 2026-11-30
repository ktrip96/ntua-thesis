import { GRAPHQL_URL } from "@/lib/suiClient";

const OBJECTS_OF_TYPE = `
  query ($type: String!, $after: String) {
    objects(first: 50, after: $after, filter: { type: $type }) {
      pageInfo { hasNextPage endCursor }
      nodes { address }
    }
  }
`;

interface ObjectsPage {
  data?: {
    objects: {
      pageInfo: { hasNextPage: boolean; endCursor: string | null };
      nodes: { address: string }[];
    };
  };
  errors?: { message: string }[];
}

// gRPC lists objects by owner only. The GraphQL service indexes the live objects by type,
// so this list does not depend on how much event history a node keeps.
export async function listObjectIdsOfType(type: string): Promise<string[]> {
  const ids: string[] = [];
  let after: string | null = null;

  do {
    const response = await fetch(GRAPHQL_URL, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ query: OBJECTS_OF_TYPE, variables: { type, after } }),
    });
    if (!response.ok) throw new Error(`GraphQL request failed with status ${response.status}`);
    const page = (await response.json()) as ObjectsPage;
    if (!page.data) throw new Error(page.errors?.[0]?.message ?? "GraphQL returned no data");

    ids.push(...page.data.objects.nodes.map((node) => node.address));
    const { hasNextPage, endCursor } = page.data.objects.pageInfo;
    after = hasNextPage ? endCursor : null;
  } while (after);

  return ids;
}
