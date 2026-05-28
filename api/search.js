const https = require('https');

// Claude API 호출
async function callClaude(apiKey, prompt) {
  return new Promise((resolve, reject) => {
    const body = JSON.stringify({
      model: 'claude-sonnet-4-20250514',
      max_tokens: 2000,
      messages: [{ role: 'user', content: prompt }]
    });

    const options = {
      hostname: 'api.anthropic.com',
      path: '/v1/messages',
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': apiKey,
        'anthropic-version': '2023-06-01',
        'Content-Length': Buffer.byteLength(body)
      }
    };

    const req = https.request(options, (res) => {
      let data = '';
      res.on('data', chunk => data += chunk);
      res.on('end', () => {
        try {
          const parsed = JSON.parse(data);
          resolve(parsed.content?.[0]?.text || '');
        } catch (e) {
          reject(e);
        }
      });
    });
    req.on('error', reject);
    req.write(body);
    req.end();
  });
}

// 유튜브 크롤링
async function scrapeYoutube(keyword) {
  return new Promise((resolve, reject) => {
    const encodedKeyword = encodeURIComponent(keyword);
    const url = `https://www.youtube.com/results?search_query=${encodedKeyword}&sp=EgIQAg%253D%253D`;

    const options = {
      hostname: 'www.youtube.com',
      path: `/results?search_query=${encodedKeyword}&sp=EgIQAg%253D%253D`,
      method: 'GET',
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
        'Accept-Language': 'ko-KR,ko;q=0.9',
        'Accept': 'text/html,application/xhtml+xml'
      }
    };

    const req = https.request(options, (res) => {
      let data = '';
      res.on('data', chunk => data += chunk);
      res.on('end', () => {
        try {
          const channels = [];
          // ytInitialData에서 채널 정보 추출
          const match = data.match(/var ytInitialData = ({.+?});<\/script>/);
          if (match) {
            const ytData = JSON.parse(match[1]);
            const contents = ytData?.contents?.twoColumnSearchResultsRenderer?.primaryContents
              ?.sectionListRenderer?.contents?.[0]?.itemSectionRenderer?.contents || [];

            for (const item of contents) {
              const ch = item.channelRenderer;
              if (ch) {
                const name = ch.title?.simpleText || '';
                const channelId = ch.channelId || '';
                const subs = ch.videoCountText?.simpleText || ch.subscriberCountText?.simpleText || '';
                const desc = ch.descriptionSnippet?.runs?.map(r => r.text).join('') || '';
                if (name && channelId) {
                  channels.push({ name, channelId, subscribers: subs, description: desc });
                }
              }
            }
          }

          // 정규식 폴백
          if (channels.length === 0) {
            const channelMatches = [...data.matchAll(/"channelId":"(UC[^"]+)","title":\{"simpleText":"([^"]+)"/g)];
            const seen = new Set();
            for (const m of channelMatches) {
              if (!seen.has(m[1])) {
                seen.add(m[1]);
                channels.push({ channelId: m[1], name: m[2], subscribers: '', description: '' });
              }
            }
          }

          resolve(channels.slice(0, 20));
        } catch (e) {
          resolve([]);
        }
      });
    });

    req.on('error', () => resolve([]));
    req.setTimeout(8000, () => { req.destroy(); resolve([]); });
    req.end();
  });
}

module.exports = async (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

  if (req.method === 'OPTIONS') return res.status(200).end();
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });

  try {
    const { keyword, keywords, advertiser, product, category, targetAge, minSubs, claudeApiKey, directPrompt } = req.body;
    const kwList = keyword ? [keyword] : (keywords || []);

    // directPrompt 모드: 채널 수집 없이 Claude API만 호출
    if (directPrompt && claudeApiKey) {
      const claudeResponse = await callClaude(claudeApiKey, directPrompt);
      let analysis;
      try {
        const jsonMatch = claudeResponse.match(/\{[\s\S]*\}/);
        analysis = jsonMatch ? JSON.parse(jsonMatch[0]) : null;
      } catch (e) {
        analysis = { raw: claudeResponse };
      }
      return res.status(200).json({ analysis });
    }

    if (!kwList || kwList.length === 0) {
      return res.status(400).json({ error: '키워드를 입력하세요' });
    }

    // 1단계: 유튜브 채널 수집
    const allChannels = [];
    const seen = new Set();

    for (const kw of kwList.slice(0, 3)) {
      const channels = await scrapeYoutube(kw);
      for (const ch of channels) {
        if (!seen.has(ch.channelId)) {
          seen.add(ch.channelId);
          allChannels.push(ch);
        }
      }
      await new Promise(r => setTimeout(r, 500));
    }

    // Claude API Key 없으면 채널만 반환
    if (!claudeApiKey) {
      return res.status(200).json({
        channels: allChannels,
        analysis: null,
        message: 'Claude API Key가 없어 채널 수집만 완료됐습니다.'
      });
    }

    // 2단계: Claude API로 분석
    const channelList = allChannels.map((ch, i) =>
      `${i + 1}. ${ch.name} | 구독자: ${ch.subscribers} | 설명: ${ch.description}`
    ).join('\n');

    const prompt = `당신은 디지털 광고 인플루언서 마케팅 전문가입니다.

## 캠페인 정보
- 광고주: ${advertiser}
- 광고 상품: ${product}
- 카테고리/소구점: ${category}
- 타겟 연령대: ${targetAge}

## 유튜브 실제 검색결과 채널 목록 (${allChannels.length}개)
${channelList}

## 요청
위 채널 목록에서 이 광고 캠페인에 가장 적합한 인플루언서를 분석해주세요.

다음 JSON 형식으로만 응답하세요 (다른 텍스트 없이):
{
  "tier1": [{"name": "채널명", "reason": "추천 이유", "score": 90, "adFormat": "광고 형태"}],
  "tier2": [{"name": "채널명", "reason": "추천 이유", "score": 75, "adFormat": "광고 형태"}],
  "tier3": [{"name": "채널명", "reason": "추천 이유", "score": 60, "adFormat": "광고 형태"}],
  "excluded": ["제외 채널명1", "제외 채널명2"]
}`;

    const claudeResponse = await callClaude(claudeApiKey, prompt);

    let analysis;
    try {
      const jsonMatch = claudeResponse.match(/\{[\s\S]*\}/);
      analysis = jsonMatch ? JSON.parse(jsonMatch[0]) : null;
    } catch (e) {
      analysis = { raw: claudeResponse };
    }

    return res.status(200).json({ channels: allChannels, analysis });

  } catch (error) {
    console.error('Error:', error);
    return res.status(500).json({ error: error.message });
  }
};