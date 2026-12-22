export interface HnItem {
  id: number;
  type?: "story" | "comment" | "job" | "poll" | "pollopt";
  by?: string;
  time?: number;
  title?: string;
  url?: string;
  text?: string;
  score?: number;
  descendants?: number;
  kids?: number[];
  deleted?: boolean;
  dead?: boolean;
}

export type SummarySource = "article" | "post" | "discussion";

export interface Summary {
  text: string | null;
  source: SummarySource;
  model: string;
  createdAt: string;
  unavailableReason?: string;
}

export interface Story {
  id: number;
  title: string;
  url: string;
  hnUrl: string;
  domain: string | null;
  by: string;
  time: number;
  score: number;
  comments: number;
  hnRank: number;
  summary: Summary | null;
}

export interface Snapshot {
  updatedAt: string | null;
  stories: Story[];
}

export interface Comment {
  id: number;
  by: string;
  time: number;
  html: string;
  replies: number;
}

export interface CommentNode {
  id: number;
  by: string;
  time: number;
  html: string;
  children: CommentNode[];
  moreReplies: number;
}
