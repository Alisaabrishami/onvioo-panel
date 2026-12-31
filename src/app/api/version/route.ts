import { connection } from "next/server";
import { APP_VERSION, BUILD_SHA, BUILD_TIME, CHANGELOG_VERSIONS } from "@/lib/version";

// Live version endpoint checked by open tabs (works on both HTTP and HTTPS)
export async function GET() {
  await connection();
  return Response.json(
    {
      version: APP_VERSION,
      buildSha: BUILD_SHA,
      buildTime: BUILD_TIME,
      versions: CHANGELOG_VERSIONS,
    },
    {
      headers: {
        "cache-control": "no-store, no-cache, must-revalidate",
      },
    },
  );
}
