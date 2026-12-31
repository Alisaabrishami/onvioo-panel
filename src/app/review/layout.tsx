import { Suspense } from "react";

// Public magic review pages load content by token per request
export default function ReviewLayout({ children }: LayoutProps<"/review">) {
  return (
    <Suspense
      fallback={
        <div className="mx-auto max-w-3xl p-4 md:py-10">
          <div className="skeleton h-96 rounded-3xl" />
        </div>
      }
    >
      {children}
    </Suspense>
  );
}
