import assert from "node:assert/strict";
import { test } from "node:test";
import { fetchCommentTree } from "../src/hn.ts";
import type { CommentNode, HnItem } from "../src/types.ts";

const items: Record<number, HnItem> = {
  1: { id: 1, by: "a", text: "top one", kids: [11, 12, 13] },
  2: { id: 2, deleted: true },
  3: { id: 3, by: "c", text: "top two", kids: [] },
  11: { id: 11, by: "d", text: "reply", kids: [111] },
  12: { id: 12, by: "e", text: "reply two" },
  13: { id: 13, by: "f", text: "reply three" },
  111: { id: 111, by: "g", text: "deep reply" },
};
const story: HnItem = { id: 100, kids: [1, 2, 3] };
const getItem = async (id: number) => items[id] ?? null;
const ids = (nodes: CommentNode[]): unknown => nodes.map((n) => [n.id, ids(n.children)]);

test("fetchCommentTree keeps HN order, skips deleted comments and nests replies", async () => {
  const tree = await fetchCommentTree(story, { topLevel: 5, perReply: 5, maxDepth: 5, maxNodes: 100 }, getItem);
  assert.deepEqual(ids(tree), [[1, [[11, [[111, []]]], [12, []], [13, []]]], [3, []]]);
  assert.equal(tree[0].moreReplies, 0);
});

test("fetchCommentTree reports replies it didn't load", async () => {
  const tree = await fetchCommentTree(story, { topLevel: 1, perReply: 2, maxDepth: 2, maxNodes: 100 }, getItem);
  assert.deepEqual(ids(tree), [[1, [[11, []], [12, []]]]]);
  assert.equal(tree[0].moreReplies, 1);
  assert.equal(tree[0].children[0].moreReplies, 1);
});
