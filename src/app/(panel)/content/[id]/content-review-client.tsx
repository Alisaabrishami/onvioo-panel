"use client";

import { useMemo } from "react";
import { VideoReviewWorkspace, type ThreadComment, type VideoSource } from "@/components/video-review-workspace";
import { addComment, finishContentVoice, startContentVoice, toggleCommentResolved } from "../actions";

export function TeamVideoWorkspace({
  contentId,
  videos,
  comments,
  canUploadVoice,
}: {
  contentId: string;
  videos: VideoSource[];
  comments: ThreadComment[];
  canUploadVoice: boolean;
}) {
  const voiceUpload = useMemo(
    () =>
      canUploadVoice
        ? {
            start: (input: { name: string; size: number; mime: string }) => startContentVoice(contentId, input),
            finish: (input: { name: string; size: number; mime: string; key: string }) => finishContentVoice(contentId, input),
          }
        : undefined,
    [contentId, canUploadVoice],
  );

  return (
    <VideoReviewWorkspace
      videos={videos}
      comments={comments}
      addCommentAction={addComment.bind(null, contentId)}
      toggleResolvedAction={(commentId, resolved) => toggleCommentResolved(contentId, commentId, resolved)}
      allowInternal
      voiceUpload={voiceUpload}
      commentPlaceholder="نظر یا نکته برای تدوین‌گر (می‌توانید ویس هم بفرستید)…"
    />
  );
}
