import { Suspense } from "react";

// Public shareable upload pages load target metadata per request
export default function PublicUploadLayout({ children }: LayoutProps<"/upload">) {
  return (
    <Suspense
      fallback={
        <div className="mx-auto max-w-2xl p-4 md:py-10">
          <div className="skeleton h-96 rounded-3xl" />
        </div>
      }
    >
      {children}
    </Suspense>
  );
}
