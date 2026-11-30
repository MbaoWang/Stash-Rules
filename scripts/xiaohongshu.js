/**
 * 小紅書去廣告 + 去浮水印腳本（Stash 原生）
 *
 * 支援功能（可透過 Stash 覆寫參數 arguments 各自開關）：
 * - splash: 攔截開屏廣告與系統推廣設定
 * - live: 過濾首頁與影片流中的直播卡片
 * - feedAds: 過濾首頁與影片流中的贊助廣告、帶貨商品卡
 * - widgets: 清理筆記內頁推廣小部件
 * - watermark: 圖片／影片／實況照片／評論區去浮水印與解除保存限制
 *
 * 同時支援 xiaohongshu.com 與海外網域 rnote.com。
 */

(() => {
  "use strict";

  const CACHE_KEYS = {
    livePhoto: "xhs_live_photo_cache",
    videoFeed: "xhs_video_feed_cache",
    commentMedia: "xhs_comment_media_cache",
  };

  const FAR_FUTURE_START = 3818332800; // 2090-12-31 00:00:00 UTC
  const FAR_FUTURE_END = 3818419199; // 2090-12-31 23:59:59 UTC

  const url = typeof $request !== "undefined" && $request ? $request.url || "" : "";
  const status =
    typeof $response !== "undefined" && $response
      ? Number($response.status || $response.statusCode || 200)
      : 0;
  const rawBody =
    typeof $response !== "undefined" && $response && typeof $response.body === "string"
      ? $response.body
      : "";

  if (!url || status !== 200 || !rawBody) {
    return $done({});
  }

  const opts = parseArgs(typeof $argument === "string" ? $argument : "");

  let obj;
  try {
    obj = JSON.parse(rawBody);
  } catch (_) {
    return $done({});
  }

  if (!obj || typeof obj !== "object" || Array.isArray(obj) || obj.success === false) {
    return $done({});
  }

  const before = JSON.stringify(obj);

  try {
    if (/\/api\/sns\/v\d+\/system_service\/splash_config(?:\/|\?|$)/.test(url)) {
      if (opts.splash) handleSplashConfig(obj);
    } else if (/\/api\/sns\/v\d+\/system_service\/config(?:\/|\?|$)/.test(url)) {
      if (opts.splash) handleSystemConfig(obj);
    } else if (/\/api\/sns\/v\d+\/system\/service\/ui\/config(?:\/|\?|$)/.test(url)) {
      if (opts.splash) handleUiConfig(obj);
    } else if (/\/api\/sns\/v\d+\/homefeed(?:\/|\?|$)/.test(url)) {
      if (opts.live || opts.feedAds) handleHomeFeed(obj, opts);
    } else if (/\/api\/sns\/v\d+\/note\/widgets(?:\/|\?|$)/.test(url)) {
      if (opts.widgets) handleNoteWidgets(obj);
    } else if (/\/api\/sns\/v\d+\/note\/videofeed(?:\/|\?|$)/.test(url)) {
      if (opts.live || opts.feedAds || opts.watermark) handleVideoFeed(obj, opts);
    } else if (/\/api\/sns\/v\d+\/note\/video\/save(?:\/|\?|$)/.test(url)) {
      if (opts.watermark) handleVideoSave(obj);
    } else if (/\/api\/sns\/v\d+\/note\/(?:imagefeed|feed)(?:\/|\?|$)/.test(url)) {
      if (opts.watermark) handleImageFeed(obj);
    } else if (/\/api\/sns\/v\d+\/note\/live_photo\/save(?:\/|\?|$)/.test(url)) {
      if (opts.watermark) handleLivePhotoSave(obj);
    } else if (/\/api\/sns\/v\d+\/note\/comment\/(?:list|sub_comments)(?:\/|\?|$)/.test(url)) {
      if (opts.watermark) handleCommentList(obj);
    } else if (/\/api\/sns\/v\d+\/interaction\/comment\/video\/download(?:\/|\?|$)/.test(url)) {
      if (opts.watermark) handleCommentVideoDownload(obj);
    } else {
      return $done({});
    }
  } catch (_) {
    return $done({});
  }

  const after = JSON.stringify(obj);
  return $done(after === before ? {} : { body: after });

  // ============================================================
  // 參數解析與共用工具
  // ============================================================

  function parseArgs(raw) {
    const defaults = {
      splash: true,
      live: true,
      feedAds: true,
      widgets: true,
      watermark: true,
    };
    if (!raw) return defaults;
    try {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === "object") {
        for (const key of Object.keys(defaults)) {
          if (typeof parsed[key] === "boolean") {
            defaults[key] = parsed[key];
          }
        }
      }
    } catch (_) {
      // 參數解析失敗時回退為預設全開
    }
    return defaults;
  }

  function hasContent(value) {
    if (!value) return false;
    if (Array.isArray(value)) return value.length > 0;
    if (typeof value === "object") return Object.keys(value).length > 0;
    return true;
  }

  function readCache(key) {
    try {
      if (typeof $persistentStore === "undefined") return null;
      const raw = $persistentStore.read(key);
      return raw ? JSON.parse(raw) : null;
    } catch (_) {
      return null;
    }
  }

  function writeCache(key, value) {
    try {
      if (typeof $persistentStore === "undefined") return;
      $persistentStore.write(JSON.stringify(value), key);
    } catch (_) {
      // 忽略持久化寫入失敗
    }
  }

  function parseEmbeddedJson(value) {
    if (!value) return null;
    if (typeof value === "object") return value;
    if (typeof value !== "string") return null;
    try {
      return JSON.parse(value);
    } catch (_) {
      return null;
    }
  }

  function isLiveItem(item) {
    if (!item || typeof item !== "object") return false;
    if (item.is_live === true) return true;
    if (typeof item.model_type === "string" && item.model_type.toLowerCase().includes("live")) {
      return true;
    }
    if (typeof item.type === "string" && item.type.toLowerCase().includes("live")) {
      return true;
    }
    return false;
  }

  function isFeedAdItem(item) {
    if (!item || typeof item !== "object") return false;
    if (item.is_ads === true) return true;
    if (hasContent(item.ads_info)) return true;
    if (hasContent(item.ad)) return true;
    if (hasContent(item.card_icon)) return true;
    if (Array.isArray(item.note_attributes) && item.note_attributes.includes("goods")) {
      return true;
    }
    if (item.has_related_goods === true) return true;
    if (typeof item.model_type === "string" && /^ads?$/i.test(item.model_type)) {
      return true;
    }
    return false;
  }

  function selectBestStream(h265List, h264List) {
    const sortByQuality = (a, b) => {
      const areaA = (a.width || 0) * (a.height || 0);
      const areaB = (b.width || 0) * (b.height || 0);
      if (areaB !== areaA) return areaB - areaA;
      return (b.avg_bitrate || b.video_bitrate || 0) - (a.avg_bitrate || a.video_bitrate || 0);
    };

    const pick = (list) => {
      if (!Array.isArray(list) || list.length === 0) return null;
      const valid = list.filter((s) => s && typeof s.master_url === "string" && s.master_url);
      if (valid.length === 0) return null;
      valid.sort(sortByQuality);
      return valid[0];
    };

    return pick(h265List) || pick(h264List);
  }

  function unlockSaveConfig(item) {
    if (!item || typeof item !== "object") return;

    if (item.media_save_config && typeof item.media_save_config === "object") {
      item.media_save_config.disable_save = false;
      item.media_save_config.disable_watermark = true;
      item.media_save_config.disable_weibo_cover = true;
    }

    if (Array.isArray(item.function_switch)) {
      for (const sw of item.function_switch) {
        if (!sw || typeof sw !== "object") continue;
        if (
          sw.type === "video_download" ||
          sw.type === "image_download" ||
          sw.enable === false
        ) {
          sw.enable = true;
          if ("reason" in sw) delete sw.reason;
        }
      }
    }

    if (Array.isArray(item.share_info?.function_entries) && item.share_info.function_entries.length > 0) {
      const entries = item.share_info.function_entries;
      const idx = entries.findIndex((entry) => entry?.type === "video_download");
      if (idx > 0) {
        const [entry] = entries.splice(idx, 1);
        entries.unshift(entry);
      } else if (idx === -1) {
        entries.unshift({ type: "video_download" });
      }
    }
  }

  // ============================================================
  // 1. 開屏廣告 & 系統設定
  // ============================================================

  function handleSplashConfig(root) {
    const groups = root?.data?.ads_groups;
    if (!Array.isArray(groups)) return;
    for (const group of groups) {
      if (!group || typeof group !== "object") continue;
      group.start_time = FAR_FUTURE_START;
      group.end_time = FAR_FUTURE_END;
      if (Array.isArray(group.ads)) {
        for (const ad of group.ads) {
          if (!ad || typeof ad !== "object") continue;
          ad.start_time = FAR_FUTURE_START;
          ad.end_time = FAR_FUTURE_END;
        }
      }
    }
  }

  function handleSystemConfig(root) {
    if (!root?.data || typeof root.data !== "object") return;
    const keys = ["app_theme", "loading_img", "splash", "store"];
    for (const key of keys) {
      if (key in root.data) delete root.data[key];
    }
  }

  function handleUiConfig(root) {
    const targets = [
      root?.data?.sideConfigHomepage?.componentConfig,
      root?.data?.sideConfigPersonalPage?.componentConfig,
    ];
    for (const cfg of targets) {
      if (!cfg || typeof cfg !== "object") continue;
      for (const key of Object.keys(cfg)) {
        if (/^sidebar_config_cny/i.test(key)) {
          cfg[key] = {};
        }
      }
    }
  }

  // ============================================================
  // 2. 首頁資訊流（直播卡片 + 贊助廣告 + 帶貨商品卡）
  // ============================================================

  function filterFeedArray(list, options) {
    const kept = [];
    for (const item of list) {
      if (!item || typeof item !== "object") {
        kept.push(item);
        continue;
      }
      if (options.live && isLiveItem(item)) continue;
      if (options.feedAds && isFeedAdItem(item)) continue;
      if (options.feedAds && item.related_ques) {
        delete item.related_ques;
      }
      kept.push(item);
    }
    return kept;
  }

  function handleHomeFeed(root, options) {
    if (Array.isArray(root.data)) {
      root.data = filterFeedArray(root.data, options);
    } else if (Array.isArray(root?.data?.items)) {
      root.data.items = filterFeedArray(root.data.items, options);
    }
  }

  // ============================================================
  // 3. 筆記內頁小部件
  // ============================================================

  function handleNoteWidgets(root) {
    if (!root?.data || typeof root.data !== "object") return;
    const keys = [
      "cooperate_binds",
      "generic",
      "note_next_step",
      "widget_list",
      "widgets_nbb",
      "widgets_ncb",
      "widgets_ndb",
    ];
    for (const key of keys) {
      if (key in root.data) delete root.data[key];
    }
  }

  // ============================================================
  // 4. 滑動影片流（過濾插播直播與廣告 + 影片去浮水印）
  // ============================================================

  function handleVideoFeed(root, options) {
    if (!Array.isArray(root.data)) return;

    const filtered = [];
    const videoCache = [];

    for (const item of root.data) {
      if (!item || typeof item !== "object") {
        filtered.push(item);
        continue;
      }
      if (options.live && isLiveItem(item)) continue;
      if (options.feedAds && isFeedAdItem(item)) continue;

      if (options.watermark) {
        unlockSaveConfig(item);
        const stream = selectBestStream(
          item?.video_info_v2?.media?.stream?.h265,
          item?.video_info_v2?.media?.stream?.h264
        );
        if (item.id && stream?.master_url) {
          videoCache.push({ id: item.id, url: stream.master_url });
        }
      }

      filtered.push(item);
    }

    root.data = filtered;

    if (options.watermark && videoCache.length > 0) {
      writeCache(CACHE_KEYS.videoFeed, videoCache);
    }
  }

  function handleVideoSave(root) {
    if (!root?.data || typeof root.data !== "object") return;

    const cached = readCache(CACHE_KEYS.videoFeed);
    if (root.data.note_id && Array.isArray(cached)) {
      const hit = cached.find((item) => item?.id === root.data.note_id && item?.url);
      if (hit) {
        root.data.download_url = hit.url;
      }
    }

    if (root.data.disable) {
      delete root.data.disable;
      if ("msg" in root.data) delete root.data.msg;
      root.data.status = 2;
    }
  }

  // ============================================================
  // 5. 圖文筆記詳情頁（圖片去浮水印、解除下載與複製限制、緩存實況圖）
  // ============================================================

  function handleImageFeed(root) {
    if (!Array.isArray(root.data) || root.data.length === 0) return;

    const livePhotos = [];

    for (const group of root.data) {
      if (!Array.isArray(group?.note_list)) continue;
      for (const note of group.note_list) {
        if (!note || typeof note !== "object") continue;

        unlockSaveConfig(note);

        if (Array.isArray(note.note_text_press_options)) {
          const hasCopy = note.note_text_press_options.some((opt) => opt?.key === "copy");
          if (!hasCopy) {
            note.note_text_press_options.push({ key: "copy", extra: "" });
          }
        }

        if (Array.isArray(note.images_list)) {
          for (const img of note.images_list) {
            if (!img || typeof img !== "object") continue;
            if (!img.live_photo_file_id || !img.live_photo?.media) continue;
            const stream = selectBestStream(
              img.live_photo.media.stream?.h265,
              img.live_photo.media.stream?.h264
            );
            if (stream?.master_url) {
              livePhotos.push({
                file_id: img.live_photo_file_id,
                video_id: img.live_photo.media.video_id || "",
                url: stream.master_url,
              });
            }
          }
        }
      }
    }

    if (livePhotos.length > 0) {
      writeCache(CACHE_KEYS.livePhoto, livePhotos);
    }
  }

  function handleLivePhotoSave(root) {
    const cached = readCache(CACHE_KEYS.livePhoto);
    if (!Array.isArray(cached) || cached.length === 0) return;

    const mediaBaseRegex = /(.*\.(?:mp4|mov|webm|m3u8|ts|avi|mkv|flv))/i;

    if (Array.isArray(root?.data?.datas) && root.data.datas.length > 0) {
      for (const target of root.data.datas) {
        if (!target || typeof target !== "object") continue;
        const hit = cached.find((item) => item?.file_id === target.file_id && item?.url);
        if (!hit) continue;
        if (target.url) {
          const match = hit.url.match(mediaBaseRegex);
          target.url = match ? match[1] : hit.url;
        } else {
          target.url = hit.url;
        }
      }
    } else {
      root.code = 0;
      root.success = true;
      root.msg = "success";
      root.data = { datas: cached };
    }
  }

  // ============================================================
  // 6. 評論區（解除表情包保存限制 + 評論區實況圖與影片去浮水印）
  // ============================================================

  function unlockCommentItem(comment, mediaItems) {
    if (!comment || typeof comment !== "object") return;

    // comment_type: 3（表情包）改為 2（圖片），media_source_type: 1 改為 0 以允許保存
    if (comment.comment_type === 3) comment.comment_type = 2;
    if (comment.media_source_type === 1) comment.media_source_type = 0;

    if (Array.isArray(comment.pictures)) {
      for (const pic of comment.pictures) {
        if (!pic?.video_id || !pic?.video_info) continue;
        const info = parseEmbeddedJson(pic.video_info);
        const stream = selectBestStream(info?.stream?.h265, info?.stream?.h264);
        if (stream?.master_url) {
          mediaItems.push({ videoId: pic.video_id, videoUrl: stream.master_url });
        }
      }
    }

    if (Array.isArray(comment.videos)) {
      for (const video of comment.videos) {
        if (!video?.video_id || !video?.video_info) continue;
        const info = parseEmbeddedJson(video.video_info);
        const stream = selectBestStream(info?.stream?.h265, info?.stream?.h264);
        if (stream?.master_url) {
          mediaItems.push({ videoId: video.video_id, videoUrl: stream.master_url });
        }
      }
    }
  }

  function handleCommentList(root) {
    const comments = root?.data?.comments;
    if (!Array.isArray(comments) || comments.length === 0) return;

    const noteId = comments[0]?.note_id || "";
    const mediaItems = [];

    for (const comment of comments) {
      unlockCommentItem(comment, mediaItems);
      if (Array.isArray(comment?.sub_comments)) {
        for (const sub of comment.sub_comments) {
          unlockCommentItem(sub, mediaItems);
        }
      }
    }

    if (mediaItems.length === 0) return;

    const prev = readCache(CACHE_KEYS.commentMedia);
    const merged =
      prev && prev.noteId === noteId && Array.isArray(prev.items)
        ? prev.items.concat(mediaItems)
        : mediaItems;

    const seen = new Set();
    const deduped = [];
    for (const entry of merged) {
      if (!entry?.videoId || seen.has(entry.videoId)) continue;
      seen.add(entry.videoId);
      deduped.push(entry);
    }

    writeCache(CACHE_KEYS.commentMedia, { noteId, items: deduped });
  }

  function handleCommentVideoDownload(root) {
    const targetId = root?.data?.video?.video_id;
    if (!targetId) return;

    const cached = readCache(CACHE_KEYS.commentMedia);
    if (!Array.isArray(cached?.items)) return;

    const hit = cached.items.find((item) => item?.videoId === targetId && item?.videoUrl);
    if (hit) {
      root.data.video.video_url = hit.videoUrl;
    }
  }
})();
