import { fetchAggregatedPublicNewsVideos } from "../../src/server/newsWireVideosHandler";

export default async function handler(req: { query?: { refresh?: string } }, res: {
  setHeader: (k: string, v: string) => void;
  status: (code: number) => { json: (body: unknown) => void };
}) {
  try {
    const refresh = req?.query?.refresh === "1";
    const videos = await fetchAggregatedPublicNewsVideos(refresh);
    res.setHeader("Cache-Control", "public, s-maxage=300, stale-while-revalidate=600");
    res.setHeader("Access-Control-Allow-Origin", "*");
    res.status(200).json({
      videos,
      count: videos.length,
      fetchedAt: new Date().toISOString(),
    });
  } catch {
    res.status(200).json({
      videos: [],
      count: 0,
      fetchedAt: new Date().toISOString(),
    });
  }
}
