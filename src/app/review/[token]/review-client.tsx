"use client";

import { useMemo } from "react";
import { ReviewPanel } from "@/app/portal/content/[id]/review-panel";
import { VideoReviewWorkspace, type ThreadComment, type VideoSource } from "@/components/video-review-workspace";
import { addCommentByToken, approveByToken, finishMagicVoice, requestChangesByToken, startMagicVoice } from "./actions";

export function MagicReviewClient({
  token,
  videos,
  comments,
  reviewing,
  canUploadVoice,
}: {
  token: string;
  videos: VideoSource[];
  comments: ThreadComment[];
  reviewing: boolean;
  canUploadVoice: boolean;
}) {
  const voiceUpload = useMemo(
    () =>
      canUploadVoice
        ? {
            start: (input: { name: string; size: number; mime: string }) => startMagicVoice(token, input),
            finish: (input: { name: string; size: number; mime: string; key: string }) => finishMagicVoice(token, input),
          }
        : undefined,
    [token, canUploadVoice],
  );

  return (
    <div className="space-y-6">
      {reviewing && (
        <ReviewPanel
          approve={approveByToken.bind(null, token)}
          requestChanges={requestChangesByToken.bind(null, token)}
          voiceUpload={voiceUpload}
        />
      )}
      <VideoReviewWorkspace
        videos={videos}
        comments={comments}
        addCommentAction={addCommentByToken.bind(null, token)}
        voiceUpload={voiceUpload}
        commentPlaceholder="نکته، نظر یا ویس خود را برای تیم بنویسید…"
        submitLabel="ارسال نظر"
      />
    </div>
  );
}
