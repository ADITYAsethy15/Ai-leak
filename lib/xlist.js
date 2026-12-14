"use strict";

/**
 * X list data layer.
 *
 * Primary source: X's official embed timeline endpoint (the one behind embedded
 * list widgets). No login, no bearer token, no RSS, no third-party mirror.
 *
 * Optional: if X_BEARER_TOKEN is set, the official X API v2 list endpoint is
 * used instead, which paginates and can cover a full 48h window.
 */

const LIST_EMBED = (id) =>
  `https://syndication.twitter.com/srv/timeline-list/list-id/${id}`;
const FX_STATUS = (handle, id) =>
  `https://api.fxtwitter.com/${handle}/status/${id}`;
const FX_PROFILE_STATUSES = (handle) =>
  `https://api.fxtwitter.com/2/profile/${encodeURIComponent(handle)}/statuses`;
const X_API = "https://api.x.com/2";

const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 " +
  "(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

const MEMBERS = [
  "AI_Screening",
  "itsnicktwt",
  "lyraxana",
  "icedritual",
  "opencode",
  "Lentils80",
  "CodeByNZ",
  "aitrackerbot",
  "notjazii",
  "StatsWire",
  "LuminaBench",
  "to_zix",
  "GoogleDeepMind",
  "testingcatalog",
  "OfficialLoganK",
];

const ENTITIES = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
};

function decodeEntities(text) {
  return String(text || "")
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) =>
      String.fromCodePoint(parseInt(hex, 16))
    )
    .replace(/&#(\d+);/g, (_, num) => String.fromCodePoint(parseInt(num, 10)))
    .replace(/&([a-z]+);/gi, (match, name) => ENTITIES[name.toLowerCase()] || match);
}

function looksTruncated(text) {
  const core = String(text || "")
    .replace(/https?:\/\/t\.co\/\S+\s*$/, "")
    .trim();
  if (!core) return false;
  if (/[…,:;]$/.test(core)) return true;
  return /[a-z0-9]$/i.test(core);
}

function parseDate(value) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) throw new Error(`bad date: ${value}`);
  return date.toISOString();
}

async function request(url, options = {}) {
  const { timeout = 20000, tries = 3, headers = {} } = options;
  let lastError;
  for (let attempt = 1; attempt <= tries; attempt += 1) {
    try {
      const response = await fetch(url, {
        headers: { "User-Agent": UA, ...headers },
        signal: AbortSignal.timeout(timeout),
      });
      if (!response.ok) {
        const body = (await response.text()).slice(0, 300);
        const error = new Error(`HTTP ${response.status} for ${url}: ${body}`);
        error.status = response.status;
        if ([429, 500, 502, 503, 504].includes(response.status)) {
          lastError = error;
          await sleep(800 * attempt);
          continue;
        }
        throw error;
      }
      return response;
    } catch (error) {
      lastError = error;
      if (attempt === tries) break;
      await sleep(800 * attempt);
    }
  }
  throw lastError || new Error(`request failed: ${url}`);
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function mediaFromTweet(tweet) {
  const entities = tweet.entities || {};
  const extended = tweet.extended_entities || {};
  return (extended.media || entities.media || []).map((item) => ({
    type: item.type || "photo",
    url: item.media_url_https || item.media_url || "",
    page: item.expanded_url || "",
  }));
}

function normalizeEmbedTweet(tweet) {
  if (!tweet || !tweet.id_str) return null;
  const user = tweet.user || {};
  const entities = tweet.entities || {};
  const text = decodeEntities(tweet.full_text || tweet.text || "");
  const media = mediaFromTweet(tweet);
  const retweeted = tweet.retweeted_status;
  const mentions = entities.user_mentions || [];
  const firstMention = mentions[0];
  const selfReply = Boolean(
    /^@/.test(text) &&
      firstMention &&
      String(firstMention.screen_name || "").toLowerCase() ===
        String(user.screen_name || "").toLowerCase()
  );
  const rtUser = retweeted ? retweeted.user || {} : {};
  const rtId = retweeted ? retweeted.id_str : "";

  return {
    id: tweet.id_str,
    created_at: parseDate(tweet.created_at),
    text,
    url:
      "https://x.com" +
      (tweet.permalink || `/${user.screen_name}/status/${tweet.id_str}`),
    author: {
      handle: user.screen_name || "",
      name: user.name || user.screen_name || "",
      avatar: user.profile_image_url_https || "",
      verified: Boolean(user.verified || user.is_blue_verified),
      followers: Number(user.followers_count || 0),
    },
    likes: Number(tweet.favorite_count || 0),
    reposts: Number(tweet.retweet_count || 0),
    replies: Number(tweet.reply_count || 0),
    quotes: Number(tweet.quote_count || 0),
    lang: tweet.lang || "",
    conversation_id: tweet.conversation_id_str || "",
    is_retweet: Boolean(retweeted) || /^RT @/.test(text),
    is_reply: /^@/.test(text) && mentions.length > 0,
    is_self_reply: selfReply,
    reply_to: /^@/.test(text) && firstMention ? firstMention.screen_name || "" : "",
    media,
    quoted: null,
    truncated: looksTruncated(text),
    retweet_of: retweeted
      ? {
          id: rtId,
          handle: rtUser.screen_name || "",
          name: rtUser.name || rtUser.screen_name || "",
          text: decodeEntities(retweeted.full_text || retweeted.text || ""),
          url: `https://x.com/${rtUser.screen_name || "i"}/status/${rtId}`,
          created_at: retweeted.created_at
            ? parseDate(retweeted.created_at)
            : null,
          media: mediaFromTweet(retweeted),
          author: {
            handle: rtUser.screen_name || "",
            name: rtUser.name || rtUser.screen_name || "",
            avatar: rtUser.profile_image_url_https || "",
            verified: Boolean(rtUser.verified || rtUser.is_blue_verified),
          },
          metrics: {
            likes: Number(retweeted.favorite_count || 0),
            reposts: Number(retweeted.retweet_count || 0),
            replies: Number(retweeted.reply_count || 0),
            quotes: Number(retweeted.quote_count || 0),
          },
        }
      : null,
    source: "embed",
  };
}

function parseEmbedPage(html) {
  const match = html.match(
    /<script id="__NEXT_DATA__" type="application\/json">([\s\S]*?)<\/script>/
  );
  if (!match) {
    throw new Error(
      "timeline data missing — X changed the embed layout or blocked this server"
    );
  }
  const data = JSON.parse(match[1]);
  const pageProps = (data.props && data.props.pageProps) || {};
  const header = pageProps.headerProps || {};
  const entries = (pageProps.timeline && pageProps.timeline.entries) || [];
  const posts = entries
    .filter((entry) => entry.type === "tweet")
    .map((entry) => normalizeEmbedTweet(entry.content && entry.content.tweet))
    .filter(Boolean);
  return { header, posts };
}

function fxMedia(item) {
  const type = item.type || "photo";
  return {
    type,
    url:
      type === "photo"
        ? item.url || item.thumbnail_url || ""
        : item.thumbnail_url || item.url || "",
    page: "",
  };
}

async function hydrateOne(post) {
  try {
    const response = await request(
      FX_STATUS(post.author.handle, post.id),
      { tries: 2, timeout: 12000 }
    );
    const payload = await response.json();
    const tweet = payload.tweet || {};
    if (tweet.text && tweet.text.length >= post.text.length) {
      post.text = decodeEntities(tweet.text);
      post.truncated = looksTruncated(post.text);
    }
    const media = (tweet.media && tweet.media.all) || [];
    if (media.length && !post.media.length) {
      post.media = media.map(fxMedia);
    }
    const quote = tweet.quote || {};
    if (quote.text) {
      post.quoted = {
        handle: (quote.author && quote.author.screen_name) || "",
        text: decodeEntities(quote.text),
      };
    }
    post.hydrated = true;
  } catch {
    /* keep the embed text */
  }
}

async function hydrateRepost(post) {
  const original = post.retweet_of;
  if (!original) return;
  try {
    const response = await request(
      FX_STATUS(post.author.handle, post.id),
      { tries: 2, timeout: 12000 }
    );
    const payload = await response.json();
    const tweet = payload.tweet || {};
    if (!tweet.text) return;
    original.text = decodeEntities(tweet.text);
    if (tweet.id) original.id = tweet.id;
    if (tweet.url) original.url = tweet.url;
    if (tweet.created_at) original.created_at = parseDate(tweet.created_at);
    const author = tweet.author || {};
    if (author.screen_name) {
      original.handle = author.screen_name;
      original.name = author.name || author.screen_name;
      original.author = {
        handle: author.screen_name,
        name: author.name || author.screen_name,
        avatar: author.avatar_url || "",
        verified: Boolean(
          author.verification && author.verification.verified
        ),
      };
    }
    original.metrics = {
      likes: Number(tweet.likes || 0),
      reposts: Number(tweet.retweets || 0),
      replies: Number(tweet.replies || 0),
      quotes: Number(tweet.quotes || 0),
    };
    const media = (tweet.media && tweet.media.all) || [];
    if (media.length) original.media = media.map(fxMedia);
    post.hydrated = true;
  } catch {
    /* keep the embed retweet text */
  }
}

async function hydrate(posts, limit) {
  const targets = posts.filter((post) => post.truncated).slice(0, limit);
  let cursor = 0;
  const workers = Array.from(
    { length: Math.min(4, targets.length) },
    async () => {
      while (cursor < targets.length) {
        const post = targets[cursor];
        cursor += 1;
        await hydrateOne(post);
        await sleep(120);
      }
    }
  );
  await Promise.all(workers);
}

async function hydrateReposts(posts, limit) {
  const targets = posts.slice(0, limit);
  let cursor = 0;
  const workers = Array.from(
    { length: Math.min(4, targets.length) },
    async () => {
      while (cursor < targets.length) {
        const post = targets[cursor];
        cursor += 1;
        await hydrateRepost(post);
        await sleep(120);
      }
    }
  );
  await Promise.all(workers);
}

const profileCache = new Map();
const PROFILE_CACHE_TTL = 120 * 1000;

function fxAuthor(author) {
  const a = author || {};
  const handle = a.screen_name || a.handle || "";
  return {
    handle,
    name: a.name || handle,
    avatar: a.avatar_url || a.avatar || "",
    verified: Boolean(a.verification && a.verification.verified),
    followers: Number(a.followers || 0),
  };
}

function fxCreatedAt(status) {
  if (status.created_timestamp) {
    return new Date(Number(status.created_timestamp) * 1000).toISOString();
  }
  return parseDate(status.created_at);
}

function normalizeFxStatus(status, requestedHandle) {
  if (!status || !status.id) return null;
  const requested = String(requestedHandle || "").toLowerCase();
  const author = fxAuthor(status.author || {});
  if (!author.handle) return null;
  const text = decodeEntities(
    status.text || (status.raw_text && status.raw_text.text) || ""
  );
  if (!text) return null;
  let createdAt;
  try {
    createdAt = fxCreatedAt(status);
  } catch {
    return null;
  }
  const media = ((status.media && status.media.all) || []).map(fxMedia);
  const metrics = {
    likes: Number(status.likes || 0),
    reposts: Number(status.reposts || 0),
    replies: Number(status.replies || 0),
    quotes: Number(status.quotes || 0),
  };
  const url =
    status.url || `https://x.com/${author.handle}/status/${status.id}`;
  const truncated = /(\.\.\.|…)\s*$/.test(text.replace(/https?:\/\/t\.co\/\S+\s*$/, ""));

  const reposterRaw = status.reposted_by || null;
  if (reposterRaw) {
    const reposter = fxAuthor(reposterRaw);
    if (!reposter.handle || reposter.handle.toLowerCase() !== requested) return null;
    const original = {
      id: status.id,
      handle: author.handle,
      name: author.name,
      text,
      url,
      created_at: createdAt,
      media,
      author,
      metrics,
    };
    return {
      id: `${status.id}:rt:${reposter.handle.toLowerCase()}`,
      created_at: createdAt,
      text: `RT @${author.handle}: ${text}`,
      url,
      author: reposter,
      likes: 0,
      reposts: 0,
      replies: 0,
      quotes: 0,
      lang: status.lang || "",
      conversation_id: "",
      is_retweet: true,
      is_reply: false,
      is_self_reply: false,
      reply_to: "",
      media: [],
      quoted: null,
      truncated: false,
      retweet_of: original,
      source: "fx-profile",
    };
  }

  if (author.handle.toLowerCase() !== requested) return null;
  const replyTo =
    (status.replying_to && status.replying_to.screen_name) || "";
  const isReply = Boolean(status.replying_to);
  const quote = status.quote || {};
  return {
    id: status.id,
    created_at: createdAt,
    text,
    url,
    author,
    likes: metrics.likes,
    reposts: metrics.reposts,
    replies: metrics.replies,
    quotes: metrics.quotes,
    lang: status.lang || "",
    conversation_id: status.conversation_id || "",
    is_retweet: false,
    is_reply: isReply,
    is_self_reply: Boolean(
      isReply && replyTo.toLowerCase() === author.handle.toLowerCase()
    ),
    reply_to: replyTo,
    media,
    quoted: quote.text
      ? {
          handle: (quote.author && quote.author.screen_name) || "",
          text: decodeEntities(quote.text),
        }
      : null,
    truncated,
    retweet_of: null,
    source: "fx-profile",
  };
}

async function fetchFxProfile(handle, cutoffMs) {
  const key = String(handle || "").toLowerCase();
  const cached = profileCache.get(key);
  if (cached && Date.now() - cached.at < PROFILE_CACHE_TTL) return cached.posts;

  const posts = [];
  const seen = new Set();
  let cursor = "";
  for (let page = 0; page < 2; page += 1) {
    const params = new URLSearchParams({ count: "100", with_replies: "1" });
    if (cursor) params.set("cursor", cursor);
    let payload;
    try {
      const response = await request(
        `${FX_PROFILE_STATUSES(handle)}?${params.toString()}`,
        { tries: 2, timeout: 15000 }
      );
      if (response.status === 204) break;
      payload = await response.json();
    } catch {
      break;
    }
    const results = Array.isArray(payload.results) ? payload.results : [];
    if (!results.length) break;
    let oldest = Infinity;
    let added = 0;
    for (const status of results) {
      const post = normalizeFxStatus(status, handle);
      if (!post || seen.has(post.id)) continue;
      seen.add(post.id);
      posts.push(post);
      added += 1;
      const time = Date.parse(post.created_at);
      if (time < oldest) oldest = time;
    }
    const nextCursor = payload.cursor && payload.cursor.bottom;
    if (!nextCursor || nextCursor === cursor || oldest < cutoffMs || !added) break;
    cursor = nextCursor;
    await sleep(120);
  }

  profileCache.set(key, { at: Date.now(), posts });
  return posts;
}

async function mergeMemberProfiles(posts, hours) {
  if (process.env.MERGE_PROFILES === "0") return posts;
  const cutoffMs = Date.now() - hours * 3600 * 1000;
  const byId = new Map(posts.map((post) => [post.id, post]));
  let cursor = 0;
  const handles = [...MEMBERS];
  const workers = Array.from(
    { length: Math.min(4, handles.length) },
    async () => {
      while (cursor < handles.length) {
        const handle = handles[cursor];
        cursor += 1;
        try {
          const profilePosts = await fetchFxProfile(handle, cutoffMs);
          for (const post of profilePosts) {
            if (Date.parse(post.created_at) < cutoffMs) continue;
            if (!byId.has(post.id)) byId.set(post.id, post);
          }
        } catch {
          /* one account failing should not break the digest */
        }
      }
    }
  );
  await Promise.all(workers);
  return [...byId.values()];
}

async function fetchEmbed(listId) {
  const response = await request(LIST_EMBED(listId), { timeout: 25000 });
  const html = await response.text();
  return parseEmbedPage(html);
}

function mapXApiTweet(tweet, users, mediaByKey, tweetsById) {
  const author = users.get(tweet.author_id) || {};
  const metrics = tweet.public_metrics || {};
  const refs = tweet.referenced_tweets || [];
  const retweetRef = refs.find((ref) => ref.type === "retweeted");
  const isRetweet = Boolean(retweetRef);
  const text = decodeEntities(
    (tweet.note_tweet && tweet.note_tweet.text) || tweet.text || ""
  );
  const media = (tweet.attachments && tweet.attachments.media_keys
    ? tweet.attachments.media_keys
    : []
  )
    .map((key) => mediaByKey.get(key))
    .filter(Boolean)
    .map((item) => ({
      type: item.type || "photo",
      url: item.url || item.preview_image_url || "",
      page: "",
    }));

  let retweetOf = null;
  if (retweetRef && tweetsById) {
    const original = tweetsById.get(retweetRef.id) || {};
    const originalAuthor = users.get(original.author_id) || {};
    const originalText = decodeEntities(
      (original.note_tweet && original.note_tweet.text) ||
        original.text ||
        ""
    );
    const originalMedia = (original.attachments &&
    original.attachments.media_keys
      ? original.attachments.media_keys
      : []
    )
      .map((key) => mediaByKey.get(key))
      .filter(Boolean)
      .map((item) => ({
        type: item.type || "photo",
        url: item.url || item.preview_image_url || "",
        page: "",
      }));
    retweetOf = {
      id: retweetRef.id,
      handle: originalAuthor.username || "",
      name: originalAuthor.name || originalAuthor.username || "",
      text: originalText,
      url: `https://x.com/${
        originalAuthor.username || "i"
      }/status/${retweetRef.id}`,
      created_at: original.created_at
        ? parseDate(original.created_at)
        : null,
      media: originalMedia,
      author: {
        handle: originalAuthor.username || "",
        name: originalAuthor.name || originalAuthor.username || "",
        avatar: originalAuthor.profile_image_url || "",
        verified: Boolean(originalAuthor.verified),
      },
      metrics: {
        likes: Number(original.public_metrics?.like_count || 0),
        reposts: Number(original.public_metrics?.retweet_count || 0),
        replies: Number(original.public_metrics?.reply_count || 0),
        quotes: Number(original.public_metrics?.quote_count || 0),
      },
    };
  }

  const isReply = refs.some((ref) => ref.type === "replied_to");

  return {
    id: tweet.id,
    created_at: parseDate(tweet.created_at),
    text,
    url: `https://x.com/${author.username || "i"}/status/${tweet.id}`,
    author: {
      handle: author.username || "",
      name: author.name || author.username || "",
      avatar: author.profile_image_url || "",
      verified: Boolean(author.verified),
      followers: Number(author.public_metrics?.followers_count || 0),
    },
    likes: Number(metrics.like_count || 0),
    reposts: Number(metrics.retweet_count || 0),
    replies: Number(metrics.reply_count || 0),
    quotes: Number(metrics.quote_count || 0),
    lang: tweet.lang || "",
    conversation_id: tweet.conversation_id || "",
    is_retweet: isRetweet,
    is_reply: isReply,
    is_self_reply: Boolean(
      isReply && tweet.in_reply_to_user_id === tweet.author_id
    ),
    reply_to: isReply
      ? (users.get(tweet.in_reply_to_user_id) || {}).username || ""
      : "",
    media,
    quoted: null,
    truncated: looksTruncated(text),
    retweet_of: retweetOf,
    source: "xapi",
  };
}

async function fetchXApi(listId, hours, token) {
  const cutoff = Date.now() - hours * 3600 * 1000;
  const users = new Map();
  const mediaByKey = new Map();
  const tweetsById = new Map();
  const posts = [];
  let nextToken = null;
  let listInfo = null;

  try {
    const response = await request(
      `${X_API}/lists/${listId}?list.fields=name,member_count,private&expansions=owner_id&user.fields=username,name`,
      { headers: { Authorization: `Bearer ${token}` }, timeout: 15000 }
    );
    const payload = await response.json();
    listInfo = payload.data || null;
  } catch {
    /* not fatal */
  }

  for (let page = 0; page < 6; page += 1) {
    const params = new URLSearchParams({
      max_results: "100",
      "tweet.fields":
        "created_at,public_metrics,entities,lang,referenced_tweets,attachments,note_tweet,in_reply_to_user_id",
      expansions:
        "author_id,attachments.media_keys,referenced_tweets.id,referenced_tweets.id.author_id",
      "user.fields": "username,name,profile_image_url,verified",
      "media.fields": "url,preview_image_url,type,alt_text",
    });
    if (nextToken) params.set("pagination_token", nextToken);

    const response = await request(
      `${X_API}/lists/${listId}/tweets?${params.toString()}`,
      { headers: { Authorization: `Bearer ${token}` }, timeout: 25000 }
    );
    const payload = await response.json();
    for (const user of (payload.includes && payload.includes.users) || []) {
      users.set(user.id, user);
    }
    for (const item of (payload.includes && payload.includes.media) || []) {
      mediaByKey.set(item.media_key, item);
    }
    for (const item of (payload.includes && payload.includes.tweets) || []) {
      tweetsById.set(item.id, item);
    }
    const batch = payload.data || [];
    for (const tweet of batch) {
      posts.push(mapXApiTweet(tweet, users, mediaByKey, tweetsById));
    }
    nextToken = (payload.meta && payload.meta.next_token) || null;
    const oldest = batch.reduce(
      (min, tweet) => Math.min(min, Date.parse(tweet.created_at)),
      Infinity
    );
    if (!nextToken || oldest < cutoff) break;
    await sleep(250);
  }

  return {
    header: {
      name: (listInfo && listInfo.name) || `List ${listId}`,
      memberCount: (listInfo && listInfo.member_count) || null,
    },
    posts,
  };
}

async function buildDigest(options = {}) {
  const listId =
    options.listId || process.env.X_LIST_ID || "2123123840767439066";
  const hours = Math.min(120, Math.max(6, Number(options.hours) || 96));
  const token = process.env.X_BEARER_TOKEN;
  const generatedAt = new Date();

  let header;
  let posts;
  let source;

  if (token) {
    const data = await fetchXApi(listId, hours, token);
    header = data.header;
    posts = data.posts;
    source = "xapi";
  } else {
    let embedError = null;
    try {
      const data = await fetchEmbed(listId);
      header = data.header;
      posts = data.posts;
    } catch (error) {
      embedError = error;
      header = {};
      posts = [];
    }
    posts = await mergeMemberProfiles(posts, hours);
    if (!posts.length && embedError) throw embedError;
    source = "embed";
  }

  const now = Date.now();
  posts = posts
    .filter((post) => {
      const time = Date.parse(post.created_at);
      return time <= now + 5 * 60 * 1000;
    })
    .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));

  const cutoff = now - hours * 3600 * 1000;
  const inWindow = posts.filter(
    (post) => Date.parse(post.created_at) >= cutoff
  );
  const feed = inWindow.filter(
    (post) => !post.is_retweet && (!post.is_reply || post.is_self_reply)
  );
  const replies = inWindow.filter(
    (post) => !post.is_retweet && post.is_reply && !post.is_self_reply
  );
  const reposts = inWindow.filter((post) => post.is_retweet);
  if (source === "embed") {
    const limit = Math.min(40, Number(process.env.HYDRATE_LIMIT || 12));
    await hydrate([...feed, ...replies], limit);
    await hydrateReposts(reposts, 20);
  }
  const hiddenReplies = replies.length;
  const seen = new Set(
    inWindow.map((post) => post.author.handle.toLowerCase())
  );
  const quiet = MEMBERS.filter((handle) => !seen.has(handle.toLowerCase()));
  const oldest = inWindow.length
    ? Math.min(...inWindow.map((post) => Date.parse(post.created_at)))
    : now;
  const coverage = Math.max(0, (now - oldest) / 3600 / 1000);

  const notes = [];
  if (source === "embed" && coverage < hours) {
    notes.push(
      `Public X embed + per-account profile feeds currently reach back about ${coverage.toFixed(
        0
      )}h. This browser also keeps local history, so routine visits extend coverage toward the full ${hours}h window.`
    );
  }
  if (source === "embed") {
    notes.push(
      "Set X_BEARER_TOKEN to use the official X API v2 list endpoint for full pagination and guaranteed 48h coverage."
    );
  }

  return {
    ok: true,
    source,
    list: {
      id: listId,
      name: header.name || `List ${listId}`,
      members: header.memberCount || MEMBERS.length,
      url: `https://x.com/i/lists/${listId}`,
    },
    window_hours: hours,
    generated_at: generatedAt.toISOString(),
    coverage_hours: Number(coverage.toFixed(1)),
    stats: {
      posts: feed.length,
      accounts: new Set(feed.map((post) => post.author.handle)).size,
      reposts: reposts.length,
      replies: replies.length,
      threads: feed.filter((post) => post.is_self_reply).length,
      fetched: posts.length,
      hidden_replies: hiddenReplies,
      hydrated: posts.filter((post) => post.hydrated).length,
    },
    members: MEMBERS,
    quiet,
    notes,
    posts: feed,
    replies,
    reposts,
  };
}

module.exports = {
  buildDigest,
  fetchEmbed,
  parseEmbedPage,
  MEMBERS,
};
