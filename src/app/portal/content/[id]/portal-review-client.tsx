"use client";

import { useMemo } from "react";
import { VideoReviewWorkspace, type ThreadComment, type VideoSource } from "@/components/video-review-workspace";
import { addClientComment, approveContent, finishPortalVoice, requestChanges, startPortalVoice } from "../actions";
import { ReviewPanel } from "./review-panel";

export function PortalVideoReview({
  contentId,
  videos,
  comments,
  reviewing,
  canUploadVoice,
}: {
  contentId: string;
  videos: VideoSource[];
  comments: ThreadComment[];
  reviewing: boolean;
  canUploadVoice: boolean;
}) {
  const voiceUpload = useMemo(
    () =>
      canUploadVoice
        ? {
            start: (input: { name: string; size: number; mime: string }) => startPortalVoice(input),
            finish: (input: { name: string; size: number; mime: string; key: string }) => finishPortalVoice(input),
          }
        : undefined,
    [canUploadVoice],
  );

  return (
    <div className="space-y-6">
      {reviewing && (
        <ReviewPanel
          approve={approveContent.bind(null, contentId)}
          requestChanges={requestChanges.bind(null, contentId)}
          voiceUpload={voiceUpload}
        />
      )}
      <VideoReviewWorkspace
        videos={videos}
        comments={comments}
        addCommentAction={addClientComment.bind(null, contentId)}
        voiceUpload={voiceUpload}
        commentPlaceholder="سؤال، نظر یا ویس برای تیم…"
        submitLabel="ارسال"
      />
    </div>
  );
}
