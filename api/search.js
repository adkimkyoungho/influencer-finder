export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

  if (req.method === 'OPTIONS') return res.status(200).end();
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });

  const { keyword } = req.body;
  if (!keyword) return res.status(400).json({ error: 'keyword required' });

  try {
    const url = `https://www.youtube.com/results?search_query=${encodeURIComponent(keyword)}&gl=KR&hl=ko`;
    const response = await fetch(url, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
        'Accept-Language': 'ko-KR,ko;q=0.9,en;q=0.8',
        'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      }
    });

    const html = await response.text();
    const channels = new Map();

    // ytInitialData JSON 파싱
    const jsonMatch = html.match(/var ytInitialData\s*=\s*(\{.+?\});\s*(?:var |<\/script>)/s);
    if (jsonMatch) {
      try {
        const json = JSON.parse(jsonMatch[1]);
        const sections = json?.contents?.twoColumnSearchResultsRenderer
          ?.primaryContents?.sectionListRenderer?.contents || [];

        for (const section of sections) {
          const items = section?.itemSectionRenderer?.contents || [];
          for (const item of items) {
            const vr = item?.videoRenderer;
            if (vr) {
              const chName = vr.ownerText?.runs?.[0]?.text;
              const title = vr.title?.runs?.[0]?.text || '';
              if (chName && chName.length > 1) {
                if (!channels.has(chName)) channels.set(chName, []);
                if (title) channels.get(chName).push(title);
              }
            }
          }
        }
      } catch(e) {}
    }

    // 폴백: 정규식
    if (channels.size === 0) {
      const matches = html.matchAll(/"ownerText":\{"runs":\[\{"text":"([^"]{2,60})"/g);
      for (const m of matches) {
        if (!channels.has(m[1])) channels.set(m[1], []);
      }
    }

    const result = Array.from(channels.entries()).map(([name, titles]) => ({
      name,
      titles: titles.slice(0, 3)
    }));

    return res.status(200).json({ channels: result, count: result.length });

  } catch(e) {
    return res.status(500).json({ error: e.message });
  }
}
