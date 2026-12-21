const { Markup } = require('telegraf');
const fs = require('fs');
const path = require('path');
const bcrypt = require('bcryptjs');
const botNotifier = require('./botNotifier');
const weeklyTracker = require('./weeklyTracker');
const memberFeatures = require('./telegramMemberFeatures');

module.exports = function setupTelegramBot({ bot, db, io, logAction, UPLOADS_DIR }) {
  if (!bot || !process.env.TG_TOKEN || process.env.TG_TOKEN === 'YOUR_TELEGRAM_BOT_TOKEN') {
    console.log('Telegram bot skipped (invalid or missing token).');
    return;
  }

  // Strict DM-Only Privacy Middleware: NEVER leak financial amounts or run queries in groups/channels
  bot.use(async (ctx, next) => {
    const allowed = await memberFeatures.enforceDmPrivacy(ctx);
    if (!allowed) return;
    return next();
  });

  // Session state cache: tgUserId -> { action: string, data?: any }
  const userStates = new Map();
  // Temporary cache for raw text posts pending decision: tgUserId -> text
  const pendingPosts = new Map();

  const escapeHtml = (str) => {
    if (!str) return '';
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');
  };

  const WEBSITE_URL = 'https://friendshub-pewx.onrender.com/';

  // Inspirational friendship quotes for welcoming users
  const FRIENDSHIP_QUOTES = [
    "“A friend is someone who knows all about you and still loves you.”",
    "“Life is better with friends.”",
    "“If you have crazy friends, you have everything.”",
    "“God gave us relatives. Thank God we can choose our friends.”",
    "“Friendship is the only cement that will ever hold the world together.”",
    "“Good friends make good times better and hard times easier.”",
    "“I'll be there for you, 'cause you're there for me too.” — F.R.I.E.N.D.S",
    "“True friends are never apart, maybe in distance but never in heart.”",
    "“There are friends, there is family, and then there are friends that become family.”",
    "“It's not that diamonds are a girl's best friend, but it's your best friends who are your diamonds.”",
    "“A sweet friendship refreshes the soul.”",
    "“Things are never quite as scary when you've got a best friend.”"
  ];

  const getRandomFriendshipQuote = () => {
    return FRIENDSHIP_QUOTES[Math.floor(Math.random() * FRIENDSHIP_QUOTES.length)];
  };

  // Keyboard generators (general persistent menu-driven UI)
  const getAdminKeyboard = (isSuperAdmin = false) => {
    return memberFeatures.getAdminPersistentKeyboard(isSuperAdmin);
  };

  const getMemberKeyboard = () => {
    return memberFeatures.getMemberPersistentKeyboard();
  };

  const getCancelKeyboard = () => {
    return Markup.keyboard([
      ['❌ Cancel']
    ]).resize().persistent(false);
  };

  const getMainKeyboard = (profile) => {
    if (!profile) return getMemberKeyboard();
    if (profile.isSuperAdmin) return getAdminKeyboard(true);
    if (profile.isAdmin) return getAdminKeyboard(false);
    return getMemberKeyboard();
  };

  // Hot session cache per Telegram user ID (prevents 5-7 sequential DB roundtrips on every menu tap)
  const PROFILE_CACHE_TTL_MS = 120000;
  const tgProfileCache = new Map();
  const tgBoundCache = new Map();
  const pendingDocuments = new Map(); // tgId -> { fileName, originalName, fileUrl, mimeType, docLabel, docIcon, mediaType, isPdf, isWord, caption, sizeBytes, createdAt }

  // Persist a Telegram-uploaded buffer both to local UPLOADS_DIR and DB file_storage (survives Render restarts)
  const persistTelegramUpload = async (fileName, buffer, mimeType) => {
    if (UPLOADS_DIR) {
      if (!fs.existsSync(UPLOADS_DIR)) {
        fs.mkdirSync(UPLOADS_DIR, { recursive: true });
      }
      fs.writeFileSync(path.join(UPLOADS_DIR, fileName), buffer);
    }

    try {
      const base64Data = buffer.toString('base64');
      const existing = await db.prepare('SELECT path FROM file_storage WHERE path = ?').get(fileName).catch(() => null);
      if (existing) {
        await db.prepare('UPDATE file_storage SET data = ?, mime_type = ? WHERE path = ?').run(base64Data, mimeType, fileName);
      } else {
        await db.prepare('INSERT INTO file_storage (path, data, mime_type) VALUES (?, ?, ?)').run(fileName, base64Data, mimeType);
      }
    } catch (e) {
      console.warn('⚠️ [Telegram] Could not backup upload to file_storage:', e.message);
    }
  };

  // Classify incoming Telegram document (focusing on PDF and Word documents)
  const classifyDocumentFile = (doc) => {
    const rawName = String(doc?.file_name || '').trim();
    const ext = path.extname(rawName).toLowerCase();
    const mime = String(doc?.mime_type || '').toLowerCase();

    if (ext === '.pdf' || mime === 'application/pdf') {
      return {
        allowed: true,
        isPdf: true,
        isWord: false,
        icon: '📕',
        label: 'PDF Document',
        defaultExt: '.pdf',
        mimeType: 'application/pdf',
        mediaType: 'file'
      };
    }

    if (
      ext === '.docx' ||
      mime === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
    ) {
      return {
        allowed: true,
        isPdf: false,
        isWord: true,
        icon: '📘',
        label: 'Word Document (.docx)',
        defaultExt: '.docx',
        mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        mediaType: 'file'
      };
    }

    if (ext === '.doc' || mime === 'application/msword') {
      return {
        allowed: true,
        isPdf: false,
        isWord: true,
        icon: '📘',
        label: 'Word Document (.doc)',
        defaultExt: '.doc',
        mimeType: 'application/msword',
        mediaType: 'file'
      };
    }

    // Also allow common spreadsheets, slides, text files, or uncompressed image documents
    const officeMap = {
      '.xlsx': { icon: '📊', label: 'Excel Spreadsheet', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', mediaType: 'file' },
      '.xls': { icon: '📊', label: 'Excel Spreadsheet', mimeType: 'application/vnd.ms-excel', mediaType: 'file' },
      '.pptx': { icon: '📽️', label: 'Presentation (.pptx)', mimeType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation', mediaType: 'file' },
      '.ppt': { icon: '📽️', label: 'Presentation (.ppt)', mimeType: 'application/vnd.ms-powerpoint', mediaType: 'file' },
      '.txt': { icon: '📝', label: 'Text Document', mimeType: 'text/plain', mediaType: 'file' },
      '.csv': { icon: '📊', label: 'CSV File', mimeType: 'text/csv', mediaType: 'file' }
    };

    if (officeMap[ext]) {
      return { allowed: true, isPdf: false, isWord: false, defaultExt: ext, ...officeMap[ext] };
    }

    if (mime.startsWith('image/') || ['.jpg', '.jpeg', '.png', '.webp', '.gif'].includes(ext)) {
      return {
        allowed: true,
        isPdf: false,
        isWord: false,
        icon: '🖼️',
        label: 'Image File',
        defaultExt: ext || '.jpg',
        mimeType: mime || 'image/jpeg',
        mediaType: 'image'
      };
    }

    return { allowed: false, ext, mime };
  };

  const formatFileSize = (bytes) => {
    const n = Number(bytes || 0);
    if (n < 1024) return `${n} B`;
    if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
    return `${(n / (1024 * 1024)).toFixed(2)} MB`;
  };

  // Record shared material into shared_materials table so every PDF, Word doc, and file is browsable in bot
  const saveSharedMaterialRecord = async (profile, ctx, docMeta, scope = 'bot') => {
    try {
      const existing = await db.prepare('SELECT id FROM shared_materials WHERE file_url = ? LIMIT 1').get(docMeta.fileUrl).catch(() => null);
      if (existing) return existing.id;

      const senderName =
        profile?.user?.full_name ||
        profile?.user?.nickname ||
        [ctx?.from?.first_name, ctx?.from?.last_name].filter(Boolean).join(' ') ||
        profile?.user?.email ||
        'Admin';

      const res = await db.prepare(
        `INSERT INTO shared_materials (
          sender_id, sender_name, sender_tg_id, file_name, original_name, file_url, mime_type, media_type, caption, size_bytes, scope, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        profile?.user?.id || null,
        senderName,
        ctx?.from?.id ? String(ctx.from.id) : null,
        docMeta.fileName,
        docMeta.originalName,
        docMeta.fileUrl,
        docMeta.mimeType || 'application/octet-stream',
        docMeta.mediaType || 'file',
        docMeta.caption || '',
        Number(docMeta.sizeBytes || 0),
        scope,
        new Date().toISOString()
      );
      return res?.lastInsertRowid || true;
    } catch (e) {
      return null;
    }
  };

  // Publish an uploaded document (PDF / Word / File) to Website Friends Chat + notify admins (including sender)
  const publishDocumentToChat = async (profile, ctx, docMeta, { suppressBotNotify = false, scope = 'chat', replyToId = null } = {}) => {
    const senderUser = profile.user || {
      id: 4,
      email: profile.isSuperAdmin ? 'ermiasgesgis@gmail.com' : 'admin@friends.local',
      nickname: profile.isSuperAdmin ? 'Super Admin' : ([ctx.from?.first_name, ctx.from?.last_name].filter(Boolean).join(' ') || 'Admin')
    };
    const now = new Date().toISOString();
    const contentText = docMeta.caption || '';

    const result = await db.prepare(
      'INSERT INTO messages (sender_id, receiver_id, reply_to_id, content, media_url, media_type, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
    ).run(senderUser.id, null, replyToId || null, contentText, docMeta.fileUrl, docMeta.mediaType || 'file', now);

    await saveSharedMaterialRecord(profile, ctx, docMeta, scope);

    const broadcastMsg = {
      id: result.lastInsertRowid,
      sender_id: senderUser.id,
      sender_email: senderUser.email,
      sender_nickname: senderUser.nickname || senderUser.full_name,
      sender_full_name: senderUser.full_name || senderUser.nickname || senderUser.email,
      sender_profile_picture: senderUser.profile_picture || null,
      receiver_id: null,
      reply_to_id: replyToId || null,
      content: contentText,
      media_url: docMeta.fileUrl,
      media_type: docMeta.mediaType || 'file',
      created_at: now
    };

    io.to('private').emit('receive_message', broadcastMsg);
    logAction(
      senderUser.id,
      'TG_POST_DOCUMENT',
      `Shared ${docMeta.docLabel} "${docMeta.originalName}" to Friends Chat via Telegram`
    );

    if (!suppressBotNotify) {
      botNotifier.notifyNewChat({
        bot, db,
        sender: senderUser,
        content: contentText,
        mediaUrl: docMeta.fileUrl,
        mediaType: docMeta.mediaType || 'file',
        receiverId: null,
        replyToId: replyToId || null,
        messageId: result.lastInsertRowid || null,
        uploadsDir: UPLOADS_DIR,
        via: 'Telegram'
      }).catch(console.error);
    }

    return broadcastMsg;
  };

  // Deliver a PDF / Word / Document directly via Telegram DM to all approved bot members & admins (including sender)
  const shareDocumentViaTelegram = async (profile, ctx, docMeta, { scope = 'bot' } = {}) => {
    const senderName =
      profile.user?.full_name ||
      profile.user?.nickname ||
      [ctx.from?.first_name, ctx.from?.last_name].filter(Boolean).join(' ') ||
      profile.user?.email ||
      'Admin';

    await saveSharedMaterialRecord(profile, ctx, docMeta, docMeta.scope || scope);

    const resolved = await botNotifier.resolveTelegramFileSource({
      db,
      mediaUrl: docMeta.fileUrl,
      uploadsDir: UPLOADS_DIR,
      fallbackFilename: docMeta.originalName
    });

    const allRecipients = await botNotifier.getApprovedMemberRecipients(db);
    let targetRecipients = allRecipients;
    if (docMeta.alreadyNotifiedAdmins) {
      // Only skip admins who ALREADY received this file during awaiting_chat_post -> notifyNewChat
      const adminIds = new Set((await botNotifier.getAdminRecipients(db)).map((id) => String(id).trim()));
      targetRecipients = allRecipients.filter((id) => !adminIds.has(String(id).trim()));
    }

    if (targetRecipients.length === 0) {
      return {
        deliveredCount: 0,
        failedCount: 0,
        allAdminsAlreadyNotified: Boolean(docMeta.alreadyNotifiedAdmins),
        noRecipients: !docMeta.alreadyNotifiedAdmins,
        targetCount: 0
      };
    }

    const headerLabel = docMeta.isPdf
      ? 'SHARED PDF DOCUMENT'
      : docMeta.isWord
        ? 'SHARED WORD DOCUMENT'
        : 'SHARED DOCUMENT';

    const tgCaption =
      `📄 <b>${headerLabel}</b>\n\n` +
      `👤 <b>Shared by:</b> ${escapeHtml(senderName)}\n` +
      `${docMeta.docIcon || '📎'} <b>File:</b> <code>${escapeHtml(docMeta.originalName)}</code>` +
      (docMeta.caption ? `\n📝 <b>Note:</b> "${escapeHtml(docMeta.caption)}"` : '');

    const res = await botNotifier.sendDocumentToRecipients(
      bot,
      db,
      resolved,
      docMeta.originalName,
      tgCaption,
      {},
      targetRecipients
    );

    logAction(
      profile.user?.id || null,
      'TG_SHARE_DOCUMENT_BOT',
      `Delivered ${docMeta.docLabel} "${docMeta.originalName}" via Telegram bot to ${res.deliveredCount} member(s)`
    );

    return { ...res, noRecipients: false, targetCount: targetRecipients.length };
  };

  const invalidateTgCache = (tgId) => {
    if (!tgId) return;
    const key = String(tgId).trim();
    tgProfileCache.delete(key);
    tgBoundCache.delete(key);
  };

  // Acknowledge callback queries ONCE immediately (eliminates button loading spinner while work runs)
  const ackCb = (ctx, text = undefined, extra = undefined) => {
    if (!ctx?.callbackQuery || ctx._cbAnswered) return Promise.resolve();
    ctx._cbAnswered = true;
    return ctx.answerCbQuery(text, extra).catch(() => { });
  };

  // Resolve user profile, role, and permissions, keeping username live & synced
  const getTelegramProfile = async (ctx) => {
    const tgId = ctx.from?.id?.toString();
    if (!tgId) return null;

    const isSuperAdminEnv = (process.env.ADMIN_CHAT_ID && tgId === process.env.ADMIN_CHAT_ID.toString());
    const rawUsername = ctx.from?.username ? ctx.from.username.replace(/^@/, '') : '';
    const cleanUsername = rawUsername ? `@${rawUsername}` : '';
    const firstName = ctx.from?.first_name || '';
    const lastName = ctx.from?.last_name || '';
    const metaKey = `${rawUsername}|${firstName}|${lastName}`;

    const cached = tgProfileCache.get(tgId);
    if (cached && cached.metaKey === metaKey && (Date.now() - cached.ts) < PROFILE_CACHE_TTL_MS) {
      return cached.profile;
    }

    // 1 & 2. Fetch bot_access and users in parallel (1 DB roundtrip instead of sequential reads)
    let [access, user] = await Promise.all([
      db.prepare('SELECT * FROM bot_access WHERE telegram_id = ?').get(tgId),
      db.prepare('SELECT * FROM users WHERE telegram_id = ?').get(tgId)
    ]);

    if (!access && rawUsername) {
      access = await db.prepare('SELECT * FROM bot_access WHERE LOWER(username) = LOWER(?)').get(rawUsername);
      if (access) {
        db.prepare('UPDATE bot_access SET telegram_id = ?, first_name = ?, last_name = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?').run(
          tgId,
          firstName || access.first_name,
          lastName || access.last_name,
          access.id
        ).catch(() => { });
        access.telegram_id = tgId;
      }
    }
    if (isSuperAdminEnv) {
      if (!access) {
        await db.prepare('INSERT INTO bot_access (telegram_id, first_name, last_name, username, role) VALUES (?, ?, ?, ?, ?)').run(
          tgId,
          firstName || 'Super Admin',
          lastName || '',
          rawUsername || 'SuperAdmin',
          'super_admin'
        );
        access = await db.prepare('SELECT * FROM bot_access WHERE telegram_id = ?').get(tgId);
      } else if (access.role !== 'super_admin') {
        db.prepare("UPDATE bot_access SET role = 'super_admin' WHERE telegram_id = ?").run(tgId).catch(() => { });
        access.role = 'super_admin';
      }
    }

    // Auto-link Super Admin or by username in users table if needed
    if (!user && isSuperAdminEnv) {
      user = await db.prepare('SELECT * FROM users WHERE role = ? ORDER BY id ASC LIMIT 1').get('super_admin');
      if (user) {
        db.prepare('UPDATE users SET telegram_id = ? WHERE id = ?').run(tgId, user.id).catch(() => { });
      }
    } else if (!user && rawUsername) {
      user = await db.prepare('SELECT * FROM users WHERE LOWER(telegram_username) = LOWER(?) OR LOWER(telegram_username) = LOWER(?)').get(cleanUsername, rawUsername);
      if (user) {
        db.prepare('UPDATE users SET telegram_id = ? WHERE id = ?').run(tgId, user.id).catch(() => { });
      }
    }

    // Synchronize changed profile metadata in background without stalling menu replies
    if (access && (
      (rawUsername && rawUsername !== access.username) ||
      (firstName && firstName !== access.first_name) ||
      (lastName && lastName !== access.last_name)
    )) {
      db.prepare('UPDATE bot_access SET username = ?, first_name = ?, last_name = ?, updated_at = CURRENT_TIMESTAMP WHERE telegram_id = ?').run(
        rawUsername || access.username,
        firstName || access.first_name,
        lastName || access.last_name,
        tgId
      ).catch(() => { });
      access.username = rawUsername || access.username;
      access.first_name = firstName || access.first_name;
      access.last_name = lastName || access.last_name;
    }

    if (user && cleanUsername && user.telegram_username !== cleanUsername) {
      db.prepare('UPDATE users SET telegram_username = ? WHERE id = ?').run(cleanUsername, user.id).catch(() => { });
      user.telegram_username = cleanUsername;
    }

    // Keep bot_access synced when user is an admin/super_admin on the platform (and not explicitly rejected)
    if (user && access && access.role !== 'rejected') {
      if (user.role === 'super_admin' && access.role !== 'super_admin') {
        db.prepare("UPDATE bot_access SET role = 'super_admin' WHERE telegram_id = ?").run(tgId).catch(() => { });
        access.role = 'super_admin';
      } else if (user.role === 'admin' && access.role !== 'admin' && access.role !== 'super_admin') {
        db.prepare("UPDATE bot_access SET role = 'admin' WHERE telegram_id = ?").run(tgId).catch(() => { });
        access.role = 'admin';
      } else if (access.role === 'pending' && (user.created_by_admin === 1 || user.role === 'authorized')) {
        db.prepare("UPDATE bot_access SET role = 'user' WHERE telegram_id = ?").run(tgId).catch(() => { });
        access.role = 'user';
      }
    }

    if (user && access && !access.user_id) {
      db.prepare('UPDATE bot_access SET user_id = ? WHERE telegram_id = ?').run(user.id, tgId).catch(() => { });
      access.user_id = user.id;
    }

    let role = 'none';
    if (isSuperAdminEnv || user?.role === 'super_admin' || access?.role === 'super_admin') {
      role = 'super_admin';
    } else if (access) {
      role = access.role;
    } else if (user) {
      role = user.role;
    }

    const profile = {
      tgId,
      access,
      user,
      role,
      username: cleanUsername,
      rawUsername,
      firstName,
      lastName,
      isSuperAdmin: role === 'super_admin',
      isAdmin: ['super_admin', 'admin'].includes(role),
      canPost: ['super_admin', 'admin'].includes(role),
      canView: ['super_admin', 'admin', 'user'].includes(role),
      isPending: role === 'pending',
      isRejected: role === 'rejected'
    };

    tgProfileCache.set(tgId, { profile, metaKey, ts: Date.now() });
    return profile;
  };

  // Helper to publish chat text to database and broadcast to Socket.IO
  const publishChatMessage = async (profile, ctx, text, replyToId = null) => {
    const senderUser = profile.user || {
      id: 4,
      email: profile.isSuperAdmin ? 'ermiasgesgis@gmail.com' : 'admin@friends.local',
      nickname: profile.isSuperAdmin ? 'Super Admin' : ([ctx.from.first_name, ctx.from.last_name].filter(Boolean).join(' ') || 'Admin')
    };
    const now = new Date().toISOString();

    const result = await db.prepare(
      'INSERT INTO messages (sender_id, receiver_id, reply_to_id, content, media_url, media_type, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
    ).run(senderUser.id, null, replyToId || null, text, null, 'text', now);

    const broadcastMsg = {
      id: result.lastInsertRowid,
      sender_id: senderUser.id,
      sender_email: senderUser.email,
      sender_nickname: senderUser.nickname,
      sender_full_name: senderUser.full_name || senderUser.nickname,
      sender_profile_picture: senderUser.profile_picture || null,
      receiver_id: null,
      reply_to_id: replyToId || null,
      content: text,
      media_url: null,
      media_type: 'text',
      created_at: now
    };

    io.to('private').emit('receive_message', broadcastMsg);
    logAction(senderUser.id, 'TG_POST_CHAT', `Posted text message via Telegram: "${text.substring(0, 50)}"`);

    botNotifier.notifyNewChat({
      bot, db,
      sender: senderUser,
      content: text,
      mediaUrl: null,
      mediaType: 'text',
      receiverId: null,
      replyToId: replyToId || null,
      messageId: result.lastInsertRowid || null,
      uploadsDir: UPLOADS_DIR,
      via: 'Telegram'
    }).catch(console.error);

    return broadcastMsg;
  };

  // Helper to publish official announcement
  // When Super Admin broadcasts an announcement, it is sent anonymously as System:
  // "📢 Official Announcement\n\n..." so other admins cannot tell who sent it.
  const publishAnnouncementMessage = async (profile, ctx, text) => {
    const senderUser = profile.user || {
      id: 4,
      email: profile.isSuperAdmin ? 'ermiasgesgis@gmail.com' : 'admin@friends.local',
      nickname: profile.isSuperAdmin ? 'Super Admin' : ([ctx.from.first_name, ctx.from.last_name].filter(Boolean).join(' ') || 'Admin')
    };
    const now = new Date().toISOString();
    const isAnonSystem = Boolean(profile.isSuperAdmin);
    const formattedContent = isAnonSystem
      ? `📢 Official Announcement\n\n${text}`
      : `📢 [OFFICIAL ANNOUNCEMENT from ${senderUser.nickname || senderUser.email}]\n\n${text}`;

    const dbSenderId = isAnonSystem ? 0 : senderUser.id;
    const dbMediaType = isAnonSystem ? 'announcement' : 'text';

    const result = await db.prepare(
      'INSERT INTO messages (sender_id, receiver_id, reply_to_id, content, media_url, media_type, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
    ).run(dbSenderId, null, null, formattedContent, null, dbMediaType, now);

    const broadcastMsg = {
      id: result.lastInsertRowid,
      sender_id: dbSenderId,
      sender_email: isAnonSystem ? 'system@friends.local' : senderUser.email,
      sender_nickname: isAnonSystem ? 'System' : senderUser.nickname,
      sender_full_name: isAnonSystem ? 'System' : (senderUser.full_name || senderUser.nickname),
      sender_profile_picture: isAnonSystem ? null : (senderUser.profile_picture || null),
      receiver_id: null,
      reply_to_id: null,
      content: formattedContent,
      media_url: null,
      media_type: dbMediaType,
      is_system_announcement: isAnonSystem,
      created_at: now
    };

    io.to('private').emit('receive_message', broadcastMsg);

    if (isAnonSystem) {
      // Deliver full announcement directly via Telegram as System to all members & admins including sender
      const tgAnnouncementHtml = `📢 <b>Official Announcement</b>\n\n${escapeHtml(text)}`;
      try {
        const recipients = new Set([
          ...(await botNotifier.getAdminRecipients(db)),
          ...(await botNotifier.getApprovedMemberRecipients(db))
        ]);
        try {
          const boundRows = await db.prepare("SELECT telegram_id FROM savings_members WHERE telegram_id IS NOT NULL AND (status IS NULL OR (status != 'deleted' AND status != 'inactive'))").all();
          for (const r of (boundRows || [])) {
            if (r?.telegram_id && /^-?\d+$/.test(String(r.telegram_id).trim())) {
              recipients.add(String(r.telegram_id).trim());
            }
          }
        } catch (e) { }
        await Promise.allSettled(
          Array.from(recipients)
            .map(chatId => bot.telegram.sendMessage(chatId, tgAnnouncementHtml, { parse_mode: 'HTML' }).catch(() => { }))
        );
      } catch (e) {
        console.warn('Could not deliver Telegram system announcement:', e.message);
      }
      // Log anonymously without user_id or "Broadcasted by Super Admin" alert
      db.prepare('INSERT INTO logs (user_id, action, details) VALUES (?, ?, ?)').run(
        null,
        'SYSTEM_ANNOUNCEMENT',
        `📢 Official Announcement delivered: "${text.substring(0, 60)}"`
      ).catch(() => { });
      try {
        io.emit('new_notification', {
          id: `sys_ann_${Date.now()}`,
          type: 'system_announcement',
          category: 'message',
          title: '📢 Official Announcement',
          description: text.substring(0, 80),
          created_at: now
        });
      } catch (e) { }
    } else {
      // Deliver Admin announcement via Telegram to all approved members & admins including the sender himself
      const senderLabel = senderUser.full_name || senderUser.nickname || senderUser.email || 'Admin';
      const tgAdminAnnounceHtml = `📢 <b>OFFICIAL ANNOUNCEMENT</b>\n👤 <b>From:</b> ${escapeHtml(senderLabel)}\n\n${escapeHtml(text)}`;
      try {
        const recipients = await botNotifier.getApprovedMemberRecipients(db);
        await Promise.allSettled(
          recipients.map(chatId => bot.telegram.sendMessage(chatId, tgAdminAnnounceHtml, { parse_mode: 'HTML' }).catch(() => { }))
        );
      } catch (e) {
        console.warn('Could not deliver Telegram admin announcement:', e.message);
      }
      logAction(senderUser.id, 'TG_BROADCAST_ANNOUNCE', `Broadcasted announcement via Telegram: "${text.substring(0, 50)}"`);
    }
    return broadcastMsg;
  };

  // Remove the blue ☰ Menu button from beside the input field and reset menu button
  bot.telegram.deleteMyCommands().catch(() => { });
  bot.telegram.setChatMenuButton({ menu_button: { type: 'default' } }).catch(() => { });

  // START HANDLER: Detects Telegram username on start and sets up access
  bot.start(async (ctx) => {
    const tgId = ctx.from.id.toString();
    const rawUsername = ctx.from.username ? ctx.from.username.replace(/^@/, '') : '';
    const username = rawUsername ? `@${rawUsername}` : null;
    const name = [ctx.from.first_name, ctx.from.last_name].filter(Boolean).join(' ') || ctx.from.username || 'Friend';
    const profile = await getTelegramProfile(ctx);

    const usernameDisplay = username
      ? `@${escapeHtml(rawUsername)}`
      : '<i>No @username set</i>';

    const quote = getRandomFriendshipQuote();

    if (profile.isSuperAdmin) {
      return ctx.reply(
        `👑 <b>Hi ${escapeHtml(name)}, welcome to F.R.I.E.N.D.S Spot!</b>\n\n` +
        `🛡️ <b>Your role:</b> SUPER ADMIN\n\n` +
        `🏷️ <b>Detected Username:</b> ${usernameDisplay}\n\n` +
        `🆔 <b>Telegram ID:</b> <code>${tgId}</code>\n\n` +
        `✅ You can interact with the bot and the website according to your assigned permissions.\n\n` +
        `✨ <i>${quote}</i>`,
        {
          parse_mode: 'HTML',
          ...getAdminKeyboard(true)
        }
      );
    }

    if (profile.isAdmin) {
      return ctx.reply(
        `👑 <b>Hi ${escapeHtml(name)}, welcome to F.R.I.E.N.D.S Spot!</b>\n\n` +
        `🛡️ <b>Your role:</b> ADMIN\n\n` +
        `🏷️ <b>Detected Username:</b> ${usernameDisplay}\n\n` +
        `🆔 <b>Telegram ID:</b> <code>${tgId}</code>\n\n` +
        `✅ You can interact with the bot and the website according to your assigned permissions.\n\n` +
        `✨ <i>${quote}</i>`,
        {
          parse_mode: 'HTML',
          ...getAdminKeyboard(false)
        }
      );
    }

    if (profile.canView && profile.role === 'user') {
      return ctx.reply(
        `👑 <b>Hi ${escapeHtml(name)}, welcome to F.R.I.E.N.D.S Spot!</b>\n\n` +
        `🛡️ <b>Your role:</b> MEMBER\n\n` +
        `🏷️ <b>Detected Username:</b> ${usernameDisplay}\n\n` +
        `🆔 <b>Telegram ID:</b> <code>${tgId}</code>\n\n` +
        `✅ You can interact with the bot and the website according to your assigned permissions.\n\n` +
        `✨ <i>${quote}</i>`,
        {
          parse_mode: 'HTML',
          ...getMemberKeyboard()
        }
      );
    }

    if (profile.isPending) {
      return ctx.reply(
        `👑 <b>Hi ${escapeHtml(name)}, welcome to F.R.I.E.N.D.S Spot!</b>\n\n` +
        `🛡️ <b>Your role:</b> PENDING APPROVAL\n\n` +
        `🏷️ <b>Detected Username:</b> ${usernameDisplay}\n\n` +
        `🆔 <b>Telegram ID:</b> <code>${tgId}</code>\n\n` +
        `⏳ <i>Your access request is currently waiting for review by the Super Admin. You will receive an instant notification right here once granted access.</i>\n\n` +
        `✨ <i>${quote}</i>`,
        {
          parse_mode: 'HTML'
        }
      );
    }

    if (profile.isRejected) {
      return ctx.reply(
        `👑 <b>Hi ${escapeHtml(name)}, welcome to F.R.I.E.N.D.S Spot!</b>\n\n` +
        `🛡️ <b>Your role:</b> RESTRICTED\n\n` +
        `🏷️ <b>Detected Username:</b> ${usernameDisplay}\n\n` +
        `🆔 <b>Telegram ID:</b> <code>${tgId}</code>\n\n` +
        `⛔ <i>Your request to access the bot was declined by the Super Admin. If you believe this is an error, please contact the administrator.</i>\n\n` +
        `✨ <i>${quote}</i>`,
        { parse_mode: 'HTML' }
      );
    }

    // Brand new Telegram user starting the bot:
    await db.prepare(`
      INSERT INTO bot_access (telegram_id, first_name, last_name, username, role)
      VALUES (?, ?, ?, ?, 'pending')
    `).run(
      tgId,
      ctx.from.first_name || '',
      ctx.from.last_name || '',
      ctx.from.username || ''
    );

    await ctx.reply(
      `👑 <b>Hi ${escapeHtml(name)}, welcome to F.R.I.E.N.D.S Spot!</b>\n\n` +
      `🛡️ <b>Your role:</b> PENDING APPROVAL\n\n` +
      `🏷️ <b>Detected Username:</b> ${usernameDisplay}\n\n` +
      `🆔 <b>Telegram ID:</b> <code>${tgId}</code>\n\n` +
      `📨 <b>Your access request has been sent to the Super Admin.</b>\n` +
      `🚫 <i>You cannot interact with private features until the Super Admin approves your request.</i>\n\n` +
      `✨ <i>${quote}</i>`,
      {
        parse_mode: 'HTML'
      }
    );

    // Dispatch an approval request to the Super Admin with inline action buttons
    if (process.env.ADMIN_CHAT_ID) {
      const usernameDisplay = username ? username : 'No username set';
      const adminNotice =
        `🔔 <b>NEW BOT ACCESS REQUEST</b>\n\n` +
        `👤 <b>Name:</b> ${escapeHtml(name)}\n` +
        `🏷️ <b>Detected Username:</b> ${escapeHtml(usernameDisplay)}\n` +
        `🆔 <b>Telegram ID:</b> <code>${tgId}</code>\n` +
        `🕒 <b>Time:</b> ${new Date().toLocaleTimeString('en-US', { timeZone: 'Africa/Addis_Ababa', hour: '2-digit', minute: '2-digit', hour12: true })}\n\n` +
        `This user has started the bot and their username was detected automatically.\n` +
        `Select an action:`;

      const approvalButtons = [
        [
          Markup.button.callback('🛡️ Approve Admin (Can Post)', `grant_admin_${tgId}`),
          Markup.button.callback('👤 Approve Member (View Only)', `grant_member_${tgId}`)
        ],
        [
          Markup.button.callback('❌ Reject Access', `grant_reject_${tgId}`)
        ]
      ];
      if (ctx.from.username) {
        approvalButtons.push([
          Markup.button.url(`🔍 Track @${ctx.from.username.replace(/^@/, '')}`, `https://t.me/${ctx.from.username.replace(/^@/, '')}`)
        ]);
      }

      try {
        await bot.telegram.sendMessage(process.env.ADMIN_CHAT_ID, adminNotice, {
          parse_mode: 'HTML',
          ...Markup.inlineKeyboard(approvalButtons)
        });
        logAction(null, 'TG_ACCESS_REQUEST_SENT', `Access request for ${name} (${usernameDisplay}) sent to Super Admin`);
      } catch (err) {
        console.error('Failed to dispatch access request to Super Admin:', err.message);
      }
    }
  });

  // SUPER ADMIN INLINE APPROVAL HANDLERS
  bot.action(/^grant_(admin|member|reject)_(\d+)$/, async (ctx) => {
    const adminProfile = await getTelegramProfile(ctx);
    if (!adminProfile.isSuperAdmin) {
      return ctx.answerCbQuery('⛔ Only Super Admin can approve or reject access requests.', { show_alert: true });
    }

    const decision = ctx.match[1]; // 'admin', 'member', or 'reject'
    const targetTgId = ctx.match[2];

    const targetAccess = await db.prepare('SELECT * FROM bot_access WHERE telegram_id = ?').get(targetTgId);
    const targetName = targetAccess
      ? ([targetAccess.first_name, targetAccess.last_name].filter(Boolean).join(' ') || targetAccess.username || targetTgId)
      : targetTgId;

    if (decision === 'admin') {
      await db.prepare("UPDATE bot_access SET role = 'admin', updated_at = CURRENT_TIMESTAMP WHERE telegram_id = ?").run(targetTgId);
      try {
        await db.prepare("UPDATE users SET role = 'admin' WHERE telegram_id = ?").run(targetTgId);
      } catch (uErr) { }
      invalidateTgCache(targetTgId);

      logAction(adminProfile.user?.id || null, 'TG_APPROVE_ADMIN', `Super Admin approved ${targetName} (${targetTgId}) as Admin`);

      await ctx.editMessageText(
        `✅ <b>REQUEST APPROVED AS ADMIN</b>\n\n` +
        `👤 User: <b>${escapeHtml(targetName)}</b>\n` +
        `🆔 Telegram ID: <code>${targetTgId}</code>\n` +
        `🛡️ Role Granted: <b>ADMIN (Full Operational Privileges)</b>\n` +
        `📅 Decision Time: ${new Date().toLocaleTimeString('en-US', { timeZone: 'Africa/Addis_Ababa' })}`,
        { parse_mode: 'HTML' }
      );
      await ctx.answerCbQuery('Approved as Admin!');

      // Notify user on Telegram
      try {
        await bot.telegram.sendMessage(
          targetTgId,
          `🎉 <b>ACCESS GRANTED BY SUPER ADMIN!</b>\n\n` +
          `🛡️ You have been granted <b>ADMIN</b> access to the F.R.I.E.N.D.S bot!\n\n` +
          `All admin features have been unlocked for you:\n` +
          `• 💬 Post messages to live chat & announcements\n` +
          `• 🖼️ Upload media to gallery\n` +
          `• 👥 View recent messages & full chat history\n` +
          `• 💰 Check savings pool & working capital\n` +
          `• 📊 View detailed financial summaries by category\n` +
          `• 🏷️ Platform directories & username tracking\n` +
          `• 🔔 Automatic real-time system alerts\n\n` +
          `👇 <b>Use the buttons below to begin:</b>`,
          {
            parse_mode: 'HTML',
            ...getAdminKeyboard(false)
          }
        );
      } catch (e) {
        console.warn(`Could not send approval message to ${targetTgId}:`, e.message);
      }

      // Notify all other admins
      botNotifier.sendToAllAdmins(
        bot, db,
        `🛡️ <b>NEW ADMIN APPROVED</b>\n\n` +
        `👤 User: <b>${escapeHtml(targetName)}</b> (<code>${targetTgId}</code>)\n` +
        `✅ Granted <b>ADMIN</b> operational privileges by Super Admin.`
      ).catch(console.error);
    } else if (decision === 'member') {
      await db.prepare("UPDATE bot_access SET role = 'user', updated_at = CURRENT_TIMESTAMP WHERE telegram_id = ?").run(targetTgId);
      invalidateTgCache(targetTgId);
      logAction(adminProfile.user?.id || null, 'TG_APPROVE_MEMBER', `Super Admin approved ${targetName} (${targetTgId}) as Member`);

      await ctx.editMessageText(
        `✅ <b>REQUEST APPROVED AS MEMBER</b>\n\n` +
        `👤 User: <b>${escapeHtml(targetName)}</b>\n` +
        `🆔 Telegram ID: <code>${targetTgId}</code>\n` +
        `👤 Role Granted: <b>MEMBER (View-Only Privileges)</b>\n` +
        `📅 Decision Time: ${new Date().toLocaleTimeString('en-US', { timeZone: 'Africa/Addis_Ababa' })}`,
        { parse_mode: 'HTML' }
      );
      await ctx.answerCbQuery('Approved as Member!');

      // Notify user on Telegram
      try {
        await bot.telegram.sendMessage(
          targetTgId,
          `🎉 <b>ACCESS GRANTED BY SUPER ADMIN!</b>\n\n` +
          `👤 You have been granted <b>MEMBER</b> access to the F.R.I.E.N.D.S bot!\n\n` +
          `You can now view messages, savings data, and community updates.\n` +
          `<i>(Note: Only Admins can publish posts to the live chat).</i>\n\n` +
          `👇 <b>Use the buttons below to explore:</b>`,
          {
            parse_mode: 'HTML',
            ...getMemberKeyboard()
          }
        );
      } catch (e) {
        console.warn(`Could not send approval message to ${targetTgId}:`, e.message);
      }
    } else if (decision === 'reject') {
      await db.prepare("UPDATE bot_access SET role = 'rejected', updated_at = CURRENT_TIMESTAMP WHERE telegram_id = ?").run(targetTgId);
      invalidateTgCache(targetTgId);
      logAction(adminProfile.user?.id || null, 'TG_REJECT_ACCESS', `Super Admin rejected ${targetName} (${targetTgId})`);

      await ctx.editMessageText(
        `❌ <b>REQUEST REJECTED</b>\n\n` +
        `👤 User: <b>${escapeHtml(targetName)}</b>\n` +
        `🆔 Telegram ID: <code>${targetTgId}</code>\n` +
        `Status: <b>ACCESS DECLINED</b>\n` +
        `📅 Decision Time: ${new Date().toLocaleTimeString('en-US', { timeZone: 'Africa/Addis_Ababa' })}`,
        { parse_mode: 'HTML' }
      );
      await ctx.answerCbQuery('Request Rejected');

      // Notify user
      try {
        await bot.telegram.sendMessage(
          targetTgId,
          `⛔ <b>Access Request Update</b>\n\n` +
          `Your request to access the F.R.I.E.N.D.S bot was reviewed and declined by the Super Admin.`,
          { parse_mode: 'HTML' }
        );
      } catch (e) {
        console.warn(`Could not send rejection message to ${targetTgId}:`, e.message);
      }
    }
  });

  // MAIN MENU: 📝 POST (Chat, Gallery, Announcement inside)
  const handlePostMenu = async (ctx) => {
    const profile = await getTelegramProfile(ctx);
    if (!profile.canPost) {
      return ctx.reply('⛔ Access Denied: Only Admins and Super Admin are permitted to publish posts.');
    }

    const text =
      `📝 <b>POST & PUBLISH MENU</b>\n\n` +
      `Choose where you would like to publish content to the platform:`;

    const buttons = [
      [
        Markup.button.callback('💬 Post to Live Chat', 'menu_post_chat'),
        Markup.button.callback('🖼️ Post to Gallery', 'menu_post_gallery')
      ],
      [
        Markup.button.callback('📄 Share PDF / Word', 'menu_post_document')
      ],
      [
        Markup.button.callback('📢 Broadcast Announcement', 'menu_post_announce')
      ],
      [
        Markup.button.callback('🔙 Go Back', ctx.callbackQuery ? 'admin_panel_home' : 'rpt_back_home'),
        Markup.button.callback('❌ Cancel', 'menu_post_cancel')
      ]
    ];

    await respondWithCard(ctx, text, Markup.inlineKeyboard(buttons));
  };

  bot.hears(['📝 Post', 'Post', '/postmenu'], handlePostMenu);

  // Sub-actions for Post Menu
  bot.action('menu_post_chat', async (ctx) => {
    const profile = await getTelegramProfile(ctx);
    if (!profile.canPost) return ctx.answerCbQuery('⛔ Access Denied', { show_alert: true });
    userStates.set(ctx.from.id.toString(), { action: 'awaiting_chat_post' });
    if (ctx.callbackQuery) await ctx.answerCbQuery();
    ctx.reply(
      '💬 <b>Post to Live Chat</b>\n\n' +
      'Please send the message you want to post to the website live chat.\n\n' +
      '<i>(Tap ❌ Cancel below if you change your mind)</i>',
      { parse_mode: 'HTML', ...getCancelKeyboard() }
    );
  });

  bot.action('menu_post_document', async (ctx) => {
    const profile = await getTelegramProfile(ctx);
    if (!profile.canPost) return ctx.answerCbQuery('⛔ Access Denied', { show_alert: true });
    userStates.set(ctx.from.id.toString(), { action: 'awaiting_document_share' });
    if (ctx.callbackQuery) await ctx.answerCbQuery();
    ctx.reply(
      '📄 <b>Share PDF or Word Document</b>\n\n' +
      'Please send a <b>PDF (.pdf)</b> or <b>Word (.doc, .docx)</b> file right now (you may include an optional caption).\n\n' +
      'Once uploaded, you can share it to <b>Website Friends Chat</b>, directly to <b>Approved Telegram Members</b>, or <b>Both</b>.\n\n' +
      '<i>(Tap ❌ Cancel below if you change your mind)</i>',
      { parse_mode: 'HTML', ...getCancelKeyboard() }
    );
  });

  bot.action('menu_post_gallery', async (ctx) => {
    const profile = await getTelegramProfile(ctx);
    if (!profile.canPost) return ctx.answerCbQuery('⛔ Access Denied', { show_alert: true });
    userStates.set(ctx.from.id.toString(), { action: 'awaiting_gallery_photo' });
    if (ctx.callbackQuery) await ctx.answerCbQuery();
    ctx.reply(
      '🖼️ <b>Post to Website Gallery</b>\n\n' +
      'Please send a photo with a caption or title. It will be published directly to the Community Gallery!\n\n' +
      '<i>(Tap ❌ Cancel below if you change your mind)</i>',
      { parse_mode: 'HTML', ...getCancelKeyboard() }
    );
  });

  bot.action('menu_post_announce', async (ctx) => {
    const profile = await getTelegramProfile(ctx);
    if (!profile.canPost) return ctx.answerCbQuery('⛔ Access Denied', { show_alert: true });
    userStates.set(ctx.from.id.toString(), { action: 'awaiting_announcement' });
    if (ctx.callbackQuery) await ctx.answerCbQuery();
    ctx.reply(
      '📢 <b>Broadcast Announcement</b>\n\n' +
      'Please send the announcement text to display across the website.\n\n' +
      '<i>(Tap ❌ Cancel below if you change your mind)</i>',
      { parse_mode: 'HTML', ...getCancelKeyboard() }
    );
  });

  bot.action('menu_post_cancel', async (ctx) => {
    userStates.delete(ctx.from.id.toString());
    const profile = await getTelegramProfile(ctx);
    if (ctx.callbackQuery) {
      await ctx.answerCbQuery('Cancelled');
      await ctx.editMessageText('❌ Post cancelled.');
      await ctx.reply('🏠 Main Menu restored.', getMainKeyboard(profile)).catch(() => {});
    }
  });

  // Direct backwards-compatibility buttons
  bot.hears('💬 Post to Chat', async (ctx) => {
    const profile = await getTelegramProfile(ctx);
    if (!profile.canPost) return ctx.reply('⛔ Only Admins can post to live chat.');
    userStates.set(ctx.from.id.toString(), { action: 'awaiting_chat_post' });
    ctx.reply('💬 <b>Post to Live Chat</b>\n\nPlease send your message, photo, or PDF/Word document:', { parse_mode: 'HTML', ...getCancelKeyboard() });
  });

  bot.hears(['📄 Share PDF / Word', 'Share PDF / Word'], async (ctx) => {
    const profile = await getTelegramProfile(ctx);
    if (!profile.canPost) return ctx.reply('⛔ Only Admins can share PDF or Word documents.');
    userStates.set(ctx.from.id.toString(), { action: 'awaiting_document_share' });
    ctx.reply('📄 <b>Share PDF or Word Document</b>\n\nPlease send a PDF (.pdf) or Word (.doc, .docx) file (max 20 MB):', { parse_mode: 'HTML', ...getCancelKeyboard() });
  });

  bot.hears('📢 Announcement', async (ctx) => {
    const profile = await getTelegramProfile(ctx);
    if (!profile.canPost) return ctx.reply('⛔ Only Admins can broadcast announcements.');
    userStates.set(ctx.from.id.toString(), { action: 'awaiting_announcement' });
    ctx.reply('📢 <b>Broadcast Announcement</b>\n\nPlease send announcement text:', { parse_mode: 'HTML', ...getCancelKeyboard() });
  });

  bot.hears('🖼️ Post to Gallery', async (ctx) => {
    const profile = await getTelegramProfile(ctx);
    if (!profile.canPost) return ctx.reply('⛔ Only Admins can post photos.');
    userStates.set(ctx.from.id.toString(), { action: 'awaiting_gallery_photo' });
    ctx.reply('🖼️ <b>Post to Gallery</b>\n\nPlease send a photo with caption:', { parse_mode: 'HTML', ...getCancelKeyboard() });
  });

  // CANCEL BUTTON: '❌ Cancel'
  const handleCancel = async (ctx) => {
    const tgId = ctx.from.id.toString();
    userStates.delete(tgId);
    pendingPosts.delete(tgId);
    pendingDocuments.delete(tgId);
    const profile = await getTelegramProfile(ctx);
    const keyboard = profile.isAdmin ? getAdminKeyboard(profile.isSuperAdmin) : getMemberKeyboard();
    ctx.reply('❌ Action cancelled.', keyboard);
  };
  bot.hears(['❌ Cancel', 'Cancel', '/cancel'], handleCancel);
  bot.command('cancel', handleCancel);

  // ==========================================
  // MAIN MENU: 👥 VIEW MESSAGES (PAGINATION, DATE FILTER, SEARCH & MEDIA SUPPORT)
  // ==========================================
  // Session map for message viewer filters: tgId -> { page, startDate, endDate, dateLabel, query }
  const msgViewerStates = new Map();

  const getAddisDateString = (daysOffset = 0) => {
    const d = new Date();
    if (daysOffset !== 0) d.setDate(d.getDate() + daysOffset);
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Africa/Addis_Ababa',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit'
    }).format(d);
  };

  const formatMediaBadge = (mediaType, mediaUrl) => {
    if (!mediaUrl) {
      if (mediaType === 'image' || mediaType === 'photo') return '🖼️ <b>[Photo Attached]</b>\n';
      if (mediaType === 'video') return '🎥 <b>[Video Attached]</b>\n';
      if (mediaType === 'audio') return '🎵 <b>[Audio Attached]</b>\n';
      if (mediaType === 'file' || mediaType === 'document') return '📎 <b>[Document Attached]</b>\n';
      return '';
    }

    let fullUrl = mediaUrl;
    if (fullUrl.startsWith('/')) {
      fullUrl = WEBSITE_URL.replace(/\/$/, '') + fullUrl;
    } else if (fullUrl.includes('localhost:5000')) {
      fullUrl = fullUrl.replace(/http:\/\/localhost:5000/g, WEBSITE_URL.replace(/\/$/, ''));
    }

    const type = (mediaType || '').toLowerCase();
    if (type === 'image' || type === 'photo' || /\.(jpe?g|png|gif|webp)$/i.test(fullUrl)) {
      return `🖼️ <b>Photo:</b> <a href="${escapeHtml(fullUrl)}">View Image</a>\n`;
    }
    if (type === 'video' || /\.(mp4|mov|webm)$/i.test(fullUrl)) {
      return `🎥 <b>Video:</b> <a href="${escapeHtml(fullUrl)}">Watch Video</a>\n`;
    }
    if (type === 'audio' || /\.(mp3|wav|ogg)$/i.test(fullUrl)) {
      return `🎵 <b>Audio:</b> <a href="${escapeHtml(fullUrl)}">Play Audio</a>\n`;
    }
    return `📎 <b>Attachment:</b> <a href="${escapeHtml(fullUrl)}">Download File</a>\n`;
  };

  const fetchMessagesPaged = async ({ page = 1, pageSize = 10, startDate = null, endDate = null, query = null }) => {
    const whereClauses = [];
    const params = [];

    if (startDate) {
      whereClauses.push('m.created_at >= ?');
      params.push(startDate + 'T00:00:00');
    }
    if (endDate) {
      whereClauses.push('m.created_at <= ?');
      params.push(endDate + 'T23:59:59.999Z');
    }
    if (query && query.trim()) {
      const qTerm = '%' + query.trim().replace(/^@/, '').toLowerCase() + '%';
      whereClauses.push(`(
        LOWER(COALESCE(m.content, '')) LIKE ? OR
        LOWER(COALESCE(u.nickname, '')) LIKE ? OR
        LOWER(COALESCE(u.full_name, '')) LIKE ? OR
        LOWER(COALESCE(u.email, '')) LIKE ?
      )`);
      params.push(qTerm, qTerm, qTerm, qTerm);
    }

    const whereSql = whereClauses.length > 0 ? `WHERE ${whereClauses.join(' AND ')}` : '';

    const countSql = `
      SELECT COUNT(*) as total
      FROM messages m
      LEFT JOIN users u ON (
        m.sender_id = u.id 
        OR (m.sender_id = 4 AND (u.id = 1 OR u.email = 'ermiasgesgis@gmail.com'))
        OR (m.sender_id = 5 AND (u.id = 12 OR u.email = 'teshomeneri8@gmail.com'))
        OR (m.sender_id = 6 AND (u.id = 10 OR u.email = 'dirshageb@gmail.com'))
      )
      ${whereSql}
    `;
    const offset = (Math.max(1, page) - 1) * pageSize;

    const selectSql = `
      SELECT m.id, m.content, m.media_url, m.media_type, m.created_at, m.sender_id,
             u.id as user_id, u.nickname, u.full_name, u.email
      FROM messages m
      LEFT JOIN users u ON (
        m.sender_id = u.id 
        OR (m.sender_id = 4 AND (u.id = 1 OR u.email = 'ermiasgesgis@gmail.com'))
        OR (m.sender_id = 5 AND (u.id = 12 OR u.email = 'teshomeneri8@gmail.com'))
        OR (m.sender_id = 6 AND (u.id = 10 OR u.email = 'dirshageb@gmail.com'))
      )
      ${whereSql}
      ORDER BY m.created_at ASC, m.id ASC
      LIMIT ? OFFSET ?
    `;

    // Run count and page query in parallel (1 roundtrip); only re-fetch if requested page exceeded clamped max
    const [countRes, firstItems] = await Promise.all([
      db.prepare(countSql).get(...params),
      db.prepare(selectSql).all(...params, pageSize, offset)
    ]);

    const total = Number(countRes?.total || 0);
    const totalPages = Math.max(1, Math.ceil(total / pageSize));
    const validPage = Math.min(Math.max(1, page), totalPages);
    const validOffset = (validPage - 1) * pageSize;
    const items = (validOffset !== offset)
      ? await db.prepare(selectSql).all(...params, pageSize, validOffset)
      : firstItems;

    return { items, total, page: validPage, totalPages, pageSize, offset: validOffset };
  };

  const renderMessageView = async (ctx, tgId, isEdit = false) => {
    const profile = await getTelegramProfile(ctx);
    if (!profile || !profile.isAdmin) {
      if (ctx.callbackQuery) await ctx.answerCbQuery('⛔ Access Denied', { show_alert: true });
      return ctx.reply('🔒 Access Denied: Only authorized Admins and Super Admins can access this feature.', getMainKeyboard(profile));
    }

    let state = msgViewerStates.get(tgId);
    if (!state) {
      state = { page: 1, startDate: null, endDate: null, dateLabel: null, query: null };
      msgViewerStates.set(tgId, state);
    }

    const { items, total, page, totalPages, offset } = await fetchMessagesPaged({
      page: state.page || 1,
      pageSize: 10,
      startDate: state.startDate,
      endDate: state.endDate,
      query: state.query
    });
    state.page = page;
    state.totalPages = totalPages;

    let text = `👥 <b>Community Messages</b> (Page ${page} of ${totalPages})\n\n`;

    if (items.length === 0) {
      text += `<i>No messages found.</i>`;
    } else {
      text += items.map((m) => {
        const dateObj = new Date(m.created_at);
        const msgDate = dateObj.toLocaleDateString('en-US', {
          timeZone: 'Africa/Addis_Ababa',
          month: 'short',
          day: 'numeric',
          year: 'numeric'
        });
        const msgTime = dateObj.toLocaleTimeString('en-US', {
          timeZone: 'Africa/Addis_Ababa',
          hour: '2-digit',
          minute: '2-digit',
          hour12: true
        });

        let senderName = '';
        if (m.sender_id === 0 || m.media_type === 'announcement' || (m.content && m.content.startsWith('📢 Official Announcement'))) {
          senderName = 'System';
        } else if (m.content && m.content.includes('[OFFICIAL ANNOUNCEMENT from ')) {
          const match = m.content.match(/\[OFFICIAL ANNOUNCEMENT from ([^\]]+)\]/i);
          if (match && match[1]) senderName = match[1].trim();
        }
        if (!senderName && (m.nickname || m.full_name || m.email)) {
          senderName = m.nickname || m.full_name || (m.email ? m.email.split('@')[0] : '');
        }
        if (!senderName) {
          const sid = Number(m.sender_id);
          if (sid === 1 || sid === 4) senderName = 'Ermias Gesgis';
          else if (sid === 10 || sid === 6) senderName = 'Dirshaye';
          else if (sid === 12 || sid === 5) senderName = 'Teshome';
          else senderName = 'Member';
        }
        const actualContent = m.content ? escapeHtml(m.content) : (m.media_url ? '[Media attachment]' : '');

        return `${escapeHtml(senderName)}\n${msgDate} | ${msgTime}\n${actualContent}`;
      }).join('\n\n');
    }

    // Build navigation buttons
    const buttons = [];
    const navRow = [];
    if (page > 1) {
      navRow.push(Markup.button.callback('◀️ Previous Page', 'msg_prev'));
    }
    if (page < totalPages) {
      navRow.push(Markup.button.callback('Next Page ▶️', 'msg_next'));
    }
    if (navRow.length > 0) {
      buttons.push(navRow);
    }

    if (totalPages > 2) {
      const jumpRow = [];
      if (page > 1) {
        jumpRow.push(Markup.button.callback('⏮️ First Page', 'msg_first'));
      }
      if (page < totalPages) {
        jumpRow.push(Markup.button.callback('⏭️ Latest Page', 'msg_last'));
      }
      if (jumpRow.length > 0) {
        buttons.push(jumpRow);
      }
    }

    buttons.push([
      Markup.button.callback('🔄 Refresh', 'msg_refresh'),
      Markup.button.callback('🔙 Go Back', state.fromAdminPanel ? 'admin_panel_home' : 'msg_main_menu')
    ]);

    const keyboard = Markup.inlineKeyboard(buttons);

    if (isEdit && ctx.callbackQuery) {
      ackCb(ctx);
      try {
        await ctx.editMessageText(text, { parse_mode: 'HTML', ...keyboard });
      } catch (err) {
        if (!err.message?.includes('message is not modified')) {
          await ctx.reply(text, { parse_mode: 'HTML', ...keyboard });
        }
      }
    } else {
      await ctx.reply(text, { parse_mode: 'HTML', ...keyboard });
    }
  };

  const renderDateFilterDialog = async (ctx) => {
    const text =
      `📅 <b>FILTER MESSAGES BY DATE</b>\n\n` +
      `Choose a timeframe preset or specify custom start and end dates:\n\n` +
      `<i>Displays only messages submitted during the selected period (5 per page).</i>`;

    const buttons = [
      [
        Markup.button.callback('📅 Today', 'msg_date_today'),
        Markup.button.callback('📅 Yesterday', 'msg_date_yesterday')
      ],
      [
        Markup.button.callback('📅 Last 7 Days', 'msg_date_week'),
        Markup.button.callback('📅 Last 30 Days', 'msg_date_month')
      ],
      [
        Markup.button.callback('✍️ Enter Custom Dates', 'msg_date_custom')
      ],
      [
        Markup.button.callback('❌ Clear Date Filter', 'msg_date_clear'),
        Markup.button.callback('🔙 Back to Messages', 'msg_date_back')
      ]
    ];

    if (ctx.callbackQuery) {
      ackCb(ctx);
      try {
        await ctx.editMessageText(text, { parse_mode: 'HTML', ...Markup.inlineKeyboard(buttons) });
      } catch (e) {
        await ctx.reply(text, { parse_mode: 'HTML', ...Markup.inlineKeyboard(buttons) });
      }
    } else {
      await ctx.reply(text, { parse_mode: 'HTML', ...Markup.inlineKeyboard(buttons) });
    }
  };

  const handleViewMessages = async (ctx) => {
    const profile = await getTelegramProfile(ctx);
    if (!profile || !profile.isAdmin) {
      if (ctx.callbackQuery) return ackCb(ctx, '⛔ Access Denied', { show_alert: true });
      return ctx.reply('🔒 Access Denied: Only authorized Admins and Super Admins can access this feature.', getMainKeyboard(profile));
    }
    ackCb(ctx);
    const tgId = ctx.from.id.toString();
    // Fresh launch: initialize with page 1
    msgViewerStates.set(tgId, { page: 1, startDate: null, endDate: null, dateLabel: null, query: null, fromAdminPanel: Boolean(ctx.callbackQuery) });
    await renderMessageView(ctx, tgId, Boolean(ctx.callbackQuery));
  };
  bot.hears(['👥 View Messages', '/messages', '5', 'View Messages', 'messages'], handleViewMessages);
  bot.command(['messages', 'viewmessages'], handleViewMessages);

  // Command: /searchmsg <query>
  bot.command(['searchmsg', 'findmsg'], async (ctx) => {
    const profile = await getTelegramProfile(ctx);
    if (!profile || !profile.isAdmin) {
      return ctx.reply('🔒 Access Denied: Only authorized Admins and Super Admins can access this feature.', getMainKeyboard(profile));
    }
    const tgId = ctx.from.id.toString();
    const rawQuery = ctx.message.text.replace(/^\/(?:searchmsg|findmsg)\s*/i, '').trim();
    if (!rawQuery) {
      userStates.set(tgId, { action: 'awaiting_msg_search' });
      return ctx.reply('🔍 <b>Search Messages</b>\n\nPlease enter the keyword, username, or Telegram ID you want to search:', { parse_mode: 'HTML', ...getCancelKeyboard() });
    }
    msgViewerStates.set(tgId, { page: 1, startDate: null, endDate: null, dateLabel: null, query: rawQuery });
    await renderMessageView(ctx, tgId, false);
  });

  // Action callbacks for Message Viewer
  bot.action('msg_prev', async (ctx) => {
    const profile = await getTelegramProfile(ctx);
    if (!profile || !profile.isAdmin) return ackCb(ctx, '⛔ Access Denied', { show_alert: true });
    ackCb(ctx);
    const tgId = ctx.from.id.toString();
    const state = msgViewerStates.get(tgId) || { page: 1, startDate: null, endDate: null, dateLabel: null, query: null };
    state.page = Math.max(1, (state.page || 1) - 1);
    msgViewerStates.set(tgId, state);
    await renderMessageView(ctx, tgId, true);
  });

  bot.action('msg_next', async (ctx) => {
    const profile = await getTelegramProfile(ctx);
    if (!profile || !profile.isAdmin) return ackCb(ctx, '⛔ Access Denied', { show_alert: true });
    ackCb(ctx);
    const tgId = ctx.from.id.toString();
    const state = msgViewerStates.get(tgId) || { page: 1, startDate: null, endDate: null, dateLabel: null, query: null };
    state.page = (state.page || 1) + 1;
    msgViewerStates.set(tgId, state);
    await renderMessageView(ctx, tgId, true);
  });

  bot.action('msg_first', async (ctx) => {
    const profile = await getTelegramProfile(ctx);
    if (!profile || !profile.isAdmin) return ackCb(ctx, '⛔ Access Denied', { show_alert: true });
    ackCb(ctx);
    const tgId = ctx.from.id.toString();
    const state = msgViewerStates.get(tgId) || { page: 1 };
    state.page = 1;
    msgViewerStates.set(tgId, state);
    await renderMessageView(ctx, tgId, true);
  });

  bot.action('msg_last', async (ctx) => {
    const profile = await getTelegramProfile(ctx);
    if (!profile || !profile.isAdmin) return ackCb(ctx, '⛔ Access Denied', { show_alert: true });
    ackCb(ctx);
    const tgId = ctx.from.id.toString();
    const state = msgViewerStates.get(tgId) || { page: 1 };
    state.page = state.totalPages || 999999;
    msgViewerStates.set(tgId, state);
    await renderMessageView(ctx, tgId, true);
  });

  bot.action('msg_refresh', async (ctx) => {
    const profile = await getTelegramProfile(ctx);
    if (!profile || !profile.isAdmin) return ackCb(ctx, '⛔ Access Denied', { show_alert: true });
    ackCb(ctx);
    const tgId = ctx.from.id.toString();
    await renderMessageView(ctx, tgId, true);
  });

  bot.action('msg_clear_filters', async (ctx) => {
    const tgId = ctx.from.id.toString();
    const state = msgViewerStates.get(tgId) || { page: 1, startDate: null, endDate: null, dateLabel: null, query: null };
    state.startDate = null;
    state.endDate = null;
    state.dateLabel = null;
    state.query = null;
    state.page = 1;
    msgViewerStates.set(tgId, state);
    await renderMessageView(ctx, tgId, true);
  });

  bot.action('msg_filter_date', async (ctx) => {
    await renderDateFilterDialog(ctx);
  });

  bot.action('msg_date_today', async (ctx) => {
    const tgId = ctx.from.id.toString();
    const state = msgViewerStates.get(tgId) || { page: 1, startDate: null, endDate: null, dateLabel: null, query: null };
    const today = getAddisDateString(0);
    state.startDate = today;
    state.endDate = today;
    state.dateLabel = `Today (${today})`;
    state.page = 1;
    msgViewerStates.set(tgId, state);
    await renderMessageView(ctx, tgId, true);
  });

  bot.action('msg_date_yesterday', async (ctx) => {
    const tgId = ctx.from.id.toString();
    const state = msgViewerStates.get(tgId) || { page: 1, startDate: null, endDate: null, dateLabel: null, query: null };
    const yesterday = getAddisDateString(-1);
    state.startDate = yesterday;
    state.endDate = yesterday;
    state.dateLabel = `Yesterday (${yesterday})`;
    state.page = 1;
    msgViewerStates.set(tgId, state);
    await renderMessageView(ctx, tgId, true);
  });

  bot.action('msg_date_week', async (ctx) => {
    const tgId = ctx.from.id.toString();
    const state = msgViewerStates.get(tgId) || { page: 1, startDate: null, endDate: null, dateLabel: null, query: null };
    const weekAgo = getAddisDateString(-7);
    const today = getAddisDateString(0);
    state.startDate = weekAgo;
    state.endDate = today;
    state.dateLabel = `Last 7 Days (${weekAgo} to ${today})`;
    state.page = 1;
    msgViewerStates.set(tgId, state);
    await renderMessageView(ctx, tgId, true);
  });

  bot.action('msg_date_month', async (ctx) => {
    const tgId = ctx.from.id.toString();
    const state = msgViewerStates.get(tgId) || { page: 1, startDate: null, endDate: null, dateLabel: null, query: null };
    const monthAgo = getAddisDateString(-30);
    const today = getAddisDateString(0);
    state.startDate = monthAgo;
    state.endDate = today;
    state.dateLabel = `Last 30 Days (${monthAgo} to ${today})`;
    state.page = 1;
    msgViewerStates.set(tgId, state);
    await renderMessageView(ctx, tgId, true);
  });

  bot.action('msg_date_clear', async (ctx) => {
    const tgId = ctx.from.id.toString();
    const state = msgViewerStates.get(tgId) || { page: 1, startDate: null, endDate: null, dateLabel: null, query: null };
    state.startDate = null;
    state.endDate = null;
    state.dateLabel = null;
    state.page = 1;
    msgViewerStates.set(tgId, state);
    await renderMessageView(ctx, tgId, true);
  });

  bot.action('msg_date_back', async (ctx) => {
    const tgId = ctx.from.id.toString();
    await renderMessageView(ctx, tgId, true);
  });

  bot.action('msg_date_custom', async (ctx) => {
    const tgId = ctx.from.id.toString();
    userStates.set(tgId, { action: 'awaiting_msg_date_filter' });
    if (ctx.callbackQuery) await ctx.answerCbQuery();
    await ctx.reply(
      `📅 <b>Custom Date Filter</b>\n\n` +
      `Please send your desired date range:\n` +
      `• <code>YYYY-MM-DD to YYYY-MM-DD</code> (e.g. <code>2026-10-01 to 2026-10-16</code>)\n` +
      `• Or single day: <code>YYYY-MM-DD</code> (e.g. <code>2026-10-15</code>)\n\n` +
      `<i>(Send ❌ Cancel or /cancel to abort)</i>`,
      { parse_mode: 'HTML', ...getCancelKeyboard() }
    );
  });

  bot.action('msg_search_prompt', async (ctx) => {
    const tgId = ctx.from.id.toString();
    userStates.set(tgId, { action: 'awaiting_msg_search' });
    if (ctx.callbackQuery) await ctx.answerCbQuery();
    await ctx.reply(
      `🔍 <b>Search Messages</b>\n\n` +
      `Please enter the keyword, username, or Telegram ID you want to find:\n\n` +
      `<i>(Send ❌ Cancel or /cancel to abort)</i>`,
      { parse_mode: 'HTML', ...getCancelKeyboard() }
    );
  });

  bot.action('msg_main_menu', async (ctx) => {
    const tgId = ctx.from.id.toString();
    msgViewerStates.delete(tgId);
    const profile = await getTelegramProfile(ctx);
    if (ctx.callbackQuery) {
      try {
        await ctx.answerCbQuery('Main Menu');
        await ctx.editMessageText(
          `🏠 <b>Returned to Main Menu</b>\n\nUse the menu buttons below to continue:`,
          { parse_mode: 'HTML' }
        );
      } catch (e) { }
      await ctx.reply(
        `🏠 <b>Main Menu</b>\n\nUse the buttons below, or tap <b>⊞</b> in your message bar to minimize or show the menu.`,
        { parse_mode: 'HTML', ...getMainKeyboard(profile) }
      ).catch(() => { });
    } else {
      await ctx.reply(
        `🏠 <b>Returned to Main Menu</b>\n\nUse the menu buttons below to continue:`,
        { parse_mode: 'HTML', ...getMainKeyboard(profile) }
      );
    }
  });

  // ==========================================
  // MAIN MENU: 💰 CHECK SAVINGS (SYNCED WITH MEMBERS DASHBOARD)
  // ==========================================
  const handleCheckSavings = async (ctx) => {
    const profile = await getTelegramProfile(ctx);
    if (!profile.canView) {
      return ctx.reply('🔒 Access Denied: You must be approved by the Super Admin to view savings data.', getMainKeyboard(profile));
    }

    try {
      // 1. Auto-sync active admins to savings_members (exact same logic as GET /api/savings/members)
      try {
        const admins = await db.prepare("SELECT nickname, full_name, email FROM users WHERE role IN ('super_admin', 'admin') AND (status != 'deleted' OR status IS NULL)").all();
        for (const admin of admins) {
          const adminName = admin.full_name || admin.nickname || admin.email;
          if (!adminName) continue;
          const existing = await db.prepare("SELECT id FROM savings_members WHERE LOWER(name) = LOWER(?)").get(adminName);
          if (!existing) {
            await db.prepare("INSERT INTO savings_members (name) VALUES (?)").run(adminName);
          }
        }
      } catch (syncErr) { }

      // 2. Fetch members and match with active users
      const allSavingsMembers = await db.prepare('SELECT * FROM savings_members ORDER BY name ASC').all();
      const allUsers = await db.prepare('SELECT nickname, full_name, email, role FROM users').all();
      const activeMembers = [];

      for (const m of allSavingsMembers) {
        const matchedUser = allUsers.find(u =>
          (u.full_name && m.name.toLowerCase().replace(/\s+/g, '') === u.full_name.toLowerCase().replace(/\s+/g, '')) ||
          (u.nickname && m.name.toLowerCase().replace(/\s+/g, '') === u.nickname.toLowerCase().replace(/\s+/g, '')) ||
          (u.full_name && m.name.toLowerCase().includes(u.full_name.toLowerCase())) ||
          (u.nickname && m.name.toLowerCase().includes(u.nickname.toLowerCase())) ||
          (u.email && u.email.toLowerCase().startsWith(m.name.split(' ')[0].toLowerCase()))
        );
        if (matchedUser && ['admin', 'super_admin'].includes(matchedUser.role)) {
          m.role = matchedUser.role;
          activeMembers.push(m);
        }
      }

      let totalSaving = 0;
      for (const m of activeMembers) {
        const trans = await db.prepare('SELECT amount, type FROM savings_transactions WHERE member_id = ?').all(m.id);
        const paid = trans.filter(t => t.type === 'payment').reduce((s, t) => s + Number(t.amount || 0), 0);
        totalSaving += paid;
      }

      const investments = await db.prepare('SELECT * FROM savings_investments').all();
      const config = await db.prepare('SELECT * FROM savings_config ORDER BY id DESC LIMIT 1').get() || { weekly_amount: 300 };

      const moneyAtWork = investments
        .filter(i => i.status === 'active')
        .reduce((s, i) => s + Number(i.allocated_amount || 0), 0);

      const completedProfits = investments
        .filter(i => i.status === 'completed')
        .reduce((s, i) => {
          const net = (i.profit !== undefined && i.profit !== null && Number(i.profit) !== 0)
            ? Number(i.profit)
            : (Number(i.projected_profit) || 0);
          return s + net;
        }, 0);

      const remainingMoney = Math.max(0, (totalSaving + completedProfits) - moneyAtWork);

      const savingsMessage =
        `💰 <b>SAVINGS & WORKING CAPITAL OVERVIEW</b>\n\n` +
        `🟡 <b>Remaining Money:</b> ETB ${remainingMoney.toLocaleString()} (Cash & Bank)\n` +
        `🔵 <b>Money at Work:</b> ETB ${moneyAtWork.toLocaleString()} (Active Investments)\n` +
        `🟢 <b>Total Saving:</b> ETB ${totalSaving.toLocaleString()} (Cumulative Pool)\n` +
        `📈 <b>Realized Profit:</b> ETB ${completedProfits.toLocaleString()}\n` +
        `👥 <b>Active Members:</b> ${activeMembers.length}\n` +
        `📅 <b>Weekly Rate:</b> ETB ${config.weekly_amount}/wk\n\n` +
        `<i>Verified live against database.</i>`;

      await ctx.reply(savingsMessage, { parse_mode: 'HTML', ...getMainKeyboard(profile) });
    } catch (err) {
      console.error('Error computing savings overview:', err);
      ctx.reply('⚠️ Error computing savings overview: ' + err.message, getMainKeyboard(profile));
    }
  };
  bot.hears(['💰 Check Savings', '💰 Savings', '/savings', 'Check Savings', 'savings'], handleCheckSavings);
  bot.command(['savings', 'checksavings'], handleCheckSavings);

  // BUTTON 6: '👤 My Identity'
  const handleMyIdentity = async (ctx) => {
    const profile = await getTelegramProfile(ctx);
    const tgId = ctx.from.id.toString();
    const name = [ctx.from.first_name, ctx.from.last_name].filter(Boolean).join(' ') || ctx.from.username || 'User';

    ctx.reply(
      `👤 <b>YOUR PLATFORM IDENTITY</b>\n\n` +
      `• <b>Name:</b> ${escapeHtml(name)}\n` +
      `• <b>Telegram ID:</b> <code>${tgId}</code>\n` +
      `• <b>Role:</b> ${profile.role.toUpperCase()}\n` +
      `• <b>View Messages:</b> ${profile.canView ? '✅ ALLOWED' : '⛔ RESTRICTED'}\n` +
      `• <b>Post to Website:</b> ${profile.canPost ? '✅ GRANTED' : '⛔ RESTRICTED'}\n` +
      `• <b>Linked Web Account:</b> ${profile.user ? escapeHtml(profile.user.email) : 'None (linked via Telegram)'}`
      , { parse_mode: 'HTML', ...getMainKeyboard(profile) });
  };
  bot.hears(['👤 My Identity', '/whoami', 'My Identity', 'whoami'], handleMyIdentity);
  bot.command(['whoami', 'identity'], handleMyIdentity);

  // Helper to respond to both text messages and callback queries
  const respondWithCard = async (ctx, htmlText, extraMarkup) => {
    if (ctx.callbackQuery) {
      ackCb(ctx);
      try {
        await ctx.editMessageText(htmlText, { parse_mode: 'HTML', ...extraMarkup });
      } catch (err) {
        if (!err.message?.includes('message is not modified')) {
          await ctx.reply(htmlText, { parse_mode: 'HTML', ...extraMarkup });
        }
      }
    } else {
      await ctx.reply(htmlText, { parse_mode: 'HTML', ...extraMarkup });
    }
  };

  // ==========================================
  // DIRECTORY & USERNAMES ENGINE
  // ==========================================

  // Universal helper to retrieve all platform users and map their Telegram identity, ID, and Email
  const getDirectoryUsers = async () => {
    // Fetch bot_access and users in parallel (1 roundtrip instead of 2)
    const [botUsers, webUsers] = await Promise.all([
      db.prepare(`
        SELECT b.telegram_id, b.username, b.first_name, b.last_name, b.role as bot_role, b.user_id,
               u.id as web_id, u.email, u.nickname, u.full_name, u.role as web_role, u.telegram_username, u.status
        FROM bot_access b
        LEFT JOIN users u ON (b.user_id = u.id OR (b.username != '' AND LOWER(REPLACE(u.telegram_username, '@', '')) = LOWER(b.username)))
        WHERE (u.status != 'deleted' OR u.status IS NULL)
      `).all(),
      db.prepare(`
        SELECT id as web_id, email, nickname, full_name, role as web_role, telegram_id, telegram_username, status
        FROM users
        WHERE (status != 'deleted' OR status IS NULL)
      `).all()
    ]);

    const directory = new Map();

    for (const b of botUsers) {
      const key = b.telegram_id || (b.web_id ? `web_${b.web_id}` : (b.username || Math.random().toString()));
      const rawName = [b.first_name, b.last_name].filter(Boolean).join(' ') || b.nickname || b.full_name || b.username || 'User';
      const rawTg = b.username ? b.username.replace(/^@/, '') : (b.telegram_username ? b.telegram_username.replace(/^@/, '') : '');
      const tgUsername = rawTg ? `@${rawTg}` : 'None';

      let effectiveRole = 'member';
      if (b.bot_role === 'super_admin' || b.web_role === 'super_admin' || (process.env.ADMIN_CHAT_ID && b.telegram_id === process.env.ADMIN_CHAT_ID.toString())) {
        effectiveRole = 'super_admin';
      } else if (b.bot_role === 'admin' || b.web_role === 'admin') {
        effectiveRole = 'admin';
      } else if (b.bot_role === 'pending') {
        effectiveRole = 'pending';
      } else if (b.bot_role === 'rejected') {
        effectiveRole = 'rejected';
      }

      directory.set(key, {
        telegram_name: rawName,
        username: tgUsername,
        raw_username: rawTg,
        telegram_id: b.telegram_id || 'Not linked',
        email: b.email || 'None',
        role: effectiveRole
      });
    }

    for (const u of webUsers) {
      if (u.telegram_id && directory.has(u.telegram_id)) {
        const item = directory.get(u.telegram_id);
        if (u.email && item.email === 'None') item.email = u.email;
        if ((u.full_name || u.nickname) && (!item.telegram_name || item.telegram_name === 'User')) {
          item.telegram_name = u.full_name || u.nickname;
        }
        continue;
      }

      const rawTg = u.telegram_username ? u.telegram_username.replace(/^@/, '') : '';
      const matchingKey = Array.from(directory.keys()).find(k => {
        const item = directory.get(k);
        return item.raw_username && rawTg && item.raw_username.toLowerCase() === rawTg.toLowerCase();
      });

      if (matchingKey) {
        const item = directory.get(matchingKey);
        if (u.email && item.email === 'None') item.email = u.email;
        continue;
      }

      const effectiveRole = (u.web_role === 'super_admin') ? 'super_admin'
        : (u.web_role === 'admin') ? 'admin'
          : 'member';

      directory.set(`web_${u.web_id}`, {
        telegram_name: u.full_name || u.nickname || 'Member',
        username: rawTg ? `@${rawTg}` : 'None',
        raw_username: rawTg,
        telegram_id: u.telegram_id || 'Not linked',
        email: u.email || 'None',
        role: effectiveRole
      });
    }

    return Array.from(directory.values());
  };

  // MAIN MENU: 🏷️ USERNAMES (Unified Hub)
  const handleUsernamesMenu = async (ctx) => {
    const profile = await getTelegramProfile(ctx);
    if (!profile.canView) {
      if (ctx.callbackQuery) return ctx.answerCbQuery('🔒 Access Denied', { show_alert: true });
      return ctx.reply('🔒 Access Denied: You must be approved by the Super Admin.');
    }

    const all = await getDirectoryUsers();
    const adminsCount = all.filter(u => ['super_admin', 'admin'].includes(u.role)).length;
    const membersCount = all.filter(u => !['super_admin', 'admin', 'pending', 'rejected'].includes(u.role)).length;

    const text =
      `🏷️ <b>USERNAMES & PLATFORM DIRECTORY</b>\n\n` +
      `Browse community members and administrators registered on the platform:\n\n` +
      `👥 <b>Members (${membersCount}):</b> Saving & active community members\n` +
      `🛡️ <b>Admins (${adminsCount}):</b> Platform administrators & super admin\n` +
      `📋 <b>All Users (${all.length}):</b> Full combined directory\n` +
      `👤 <b>My Identity:</b> Your detected username and permissions\n\n` +
      `<i>Select an option below to view details:</i>`;

    const buttons = [
      [
        Markup.button.callback(`👥 Members List (${membersCount})`, 'unames_members'),
        Markup.button.callback(`🛡️ Admins List (${adminsCount})`, 'unames_admins')
      ],
      [
        Markup.button.callback(`📋 View All (${all.length})`, 'unames_all'),
        Markup.button.callback('🔍 My Username', 'unames_my_profile')
      ]
    ];

    await respondWithCard(ctx, text, Markup.inlineKeyboard(buttons));
  };

  // Sub-Action: List Members
  const handleListMembersDirectory = async (ctx) => {
    const profile = await getTelegramProfile(ctx);
    if (!profile.canView) {
      if (ctx.callbackQuery) return ctx.answerCbQuery('🔒 Access Denied', { show_alert: true });
      return ctx.reply('🔒 Access Denied.');
    }

    const all = await getDirectoryUsers();
    const members = all.filter(u => !['super_admin', 'admin', 'pending', 'rejected'].includes(u.role));

    let text = `👥 <b>MEMBERS DIRECTORY (${members.length})</b>\n\n`;

    if (members.length === 0) {
      text += `<i>No regular members registered yet.</i>`;
    } else {
      members.forEach((m, idx) => {
        const tgLink = (m.raw_username && m.username !== 'None') ? ` <a href="https://t.me/${escapeHtml(m.raw_username)}">[Profile]</a>` : '';
        text +=
          `<b>${idx + 1}. Telegram Name:</b> ${escapeHtml(m.telegram_name)}\n` +
          `   <b>Username:</b> ${escapeHtml(m.username)}${tgLink}\n` +
          `   <b>ID:</b> <code>${escapeHtml(m.telegram_id)}</code>\n` +
          `   <b>Email:</b> <code>${escapeHtml(m.email)}</code>\n\n`;
      });
    }

    const buttons = [
      [
        Markup.button.callback('🛡️ View Admins', 'unames_admins'),
        Markup.button.callback('📋 View All', 'unames_all')
      ],
      [
        Markup.button.callback('⬅️ Back to Usernames Menu', 'unames_menu')
      ]
    ];

    await respondWithCard(ctx, text, Markup.inlineKeyboard(buttons));
  };

  // Sub-Action: List Admins
  const handleListAdminsDirectory = async (ctx) => {
    const profile = await getTelegramProfile(ctx);
    if (!profile.canView) {
      if (ctx.callbackQuery) return ctx.answerCbQuery('🔒 Access Denied', { show_alert: true });
      return ctx.reply('🔒 Access Denied.');
    }

    const all = await getDirectoryUsers();
    const admins = all.filter(u => ['super_admin', 'admin'].includes(u.role));

    let text = `🛡️ <b>ADMINISTRATORS DIRECTORY (${admins.length})</b>\n\n`;

    if (admins.length === 0) {
      text += `<i>No administrators registered.</i>`;
    } else {
      admins.forEach((a, idx) => {
        const roleBadge = a.role === 'super_admin' ? '👑 SUPER ADMIN' : '🛡️ ADMIN';
        const tgLink = (a.raw_username && a.username !== 'None') ? ` <a href="https://t.me/${escapeHtml(a.raw_username)}">[Profile]</a>` : '';
        text +=
          `<b>${idx + 1}. Telegram Name:</b> ${escapeHtml(a.telegram_name)} (<i>${roleBadge}</i>)\n` +
          `   <b>Username:</b> ${escapeHtml(a.username)}${tgLink}\n` +
          `   <b>ID:</b> <code>${escapeHtml(a.telegram_id)}</code>\n` +
          `   <b>Email:</b> <code>${escapeHtml(a.email)}</code>\n\n`;
      });
    }

    const buttons = [
      [
        Markup.button.callback('👥 View Members', 'unames_members'),
        Markup.button.callback('📋 View All', 'unames_all')
      ],
      [
        Markup.button.callback('⬅️ Back to Usernames Menu', 'unames_menu')
      ]
    ];

    await respondWithCard(ctx, text, Markup.inlineKeyboard(buttons));
  };

  // Sub-Action: List All Users (Grouped)
  const handleListAllUsersDirectory = async (ctx) => {
    const profile = await getTelegramProfile(ctx);
    if (!profile.canView) {
      if (ctx.callbackQuery) return ctx.answerCbQuery('🔒 Access Denied', { show_alert: true });
      return ctx.reply('🔒 Access Denied.');
    }

    const all = await getDirectoryUsers();
    const admins = all.filter(u => ['super_admin', 'admin'].includes(u.role));
    const members = all.filter(u => !['super_admin', 'admin', 'pending', 'rejected'].includes(u.role));

    let text = `📋 <b>ALL PLATFORM USERS (${all.length})</b>\n\n`;

    if (admins.length > 0) {
      text += `🛡️ <b>ADMINS:</b>\n`;
      admins.forEach((a, idx) => {
        const roleBadge = a.role === 'super_admin' ? '👑 SUPER ADMIN' : '🛡️ ADMIN';
        const tgLink = (a.raw_username && a.username !== 'None') ? ` <a href="https://t.me/${escapeHtml(a.raw_username)}">[Profile]</a>` : '';
        text +=
          `<b>${idx + 1}. Telegram Name:</b> ${escapeHtml(a.telegram_name)} (<i>${roleBadge}</i>)\n` +
          `   <b>Username:</b> ${escapeHtml(a.username)}${tgLink}\n` +
          `   <b>ID:</b> <code>${escapeHtml(a.telegram_id)}</code>\n` +
          `   <b>Email:</b> <code>${escapeHtml(a.email)}</code>\n\n`;
      });
    }

    if (members.length > 0) {
      text += `👥 <b>MEMBERS:</b>\n`;
      members.forEach((m, idx) => {
        const tgLink = (m.raw_username && m.username !== 'None') ? ` <a href="https://t.me/${escapeHtml(m.raw_username)}">[Profile]</a>` : '';
        text +=
          `<b>${idx + 1}. Telegram Name:</b> ${escapeHtml(m.telegram_name)}\n` +
          `   <b>Username:</b> ${escapeHtml(m.username)}${tgLink}\n` +
          `   <b>ID:</b> <code>${escapeHtml(m.telegram_id)}</code>\n` +
          `   <b>Email:</b> <code>${escapeHtml(m.email)}</code>\n\n`;
      });
    }

    const buttons = [
      [
        Markup.button.callback('👥 Members Only', 'unames_members'),
        Markup.button.callback('🛡️ Admins Only', 'unames_admins')
      ],
      [
        Markup.button.callback('⬅️ Back to Usernames Menu', 'unames_menu')
      ]
    ];

    await respondWithCard(ctx, text, Markup.inlineKeyboard(buttons));
  };

  // Sub-Action: My Username details
  const handleMyUsernameProfile = async (ctx) => {
    const profile = await getTelegramProfile(ctx);
    const tgId = ctx.from.id.toString();
    const rawUsername = ctx.from.username ? ctx.from.username.replace(/^@/, '') : '';
    const cleanUsername = rawUsername ? `@${rawUsername}` : '';
    const fullName = [ctx.from.first_name, ctx.from.last_name].filter(Boolean).join(' ') || rawUsername || 'User';

    const actionButtons = [];
    if (rawUsername) {
      actionButtons.push([
        Markup.button.url('🔗 Open Profile (t.me)', `https://t.me/${rawUsername}`),
        Markup.button.callback('🔄 Re-scan Username', 'unames_my_profile')
      ]);
    } else {
      actionButtons.push([
        Markup.button.callback('🔄 Re-scan Username', 'unames_my_profile')
      ]);
    }
    actionButtons.push([
      Markup.button.callback('⬅️ Back to Usernames Menu', 'unames_menu')
    ]);

    let messageText = '';
    if (rawUsername) {
      messageText =
        `🏷️ <b>MY TELEGRAM USERNAME</b>\n\n` +
        `👤 <b>Telegram Name:</b> ${escapeHtml(fullName)}\n` +
        `🏷️ <b>Username:</b> <code>${escapeHtml(cleanUsername)}</code>\n` +
        `🆔 <b>ID:</b> <code>${tgId}</code>\n` +
        `📧 <b>Email:</b> <code>${escapeHtml(profile.user ? profile.user.email : 'Not linked to web account')}</code>\n` +
        `🛡️ <b>Role:</b> ${profile.role.toUpperCase()}\n` +
        `🔒 <b>Posting Rights:</b> ${profile.canPost ? '✅ GRANTED' : '⛔ VIEW-ONLY'}\n\n` +
        `📡 <i>Live synchronized with database.</i>`;
    } else {
      messageText =
        `⚠️ <b>NO USERNAME DETECTED</b>\n\n` +
        `👤 <b>Name:</b> ${escapeHtml(fullName)}\n` +
        `🆔 <b>Telegram ID:</b> <code>${tgId}</code>\n` +
        `🏷️ <b>Telegram @Username:</b> <i>Not Set</i>\n\n` +
        `Your Telegram account does not currently have a public username configured in Telegram settings.\n\n` +
        `📝 <b>To set your username:</b>\n` +
        `1. Open Telegram Settings\n` +
        `2. Tap <b>Edit Profile</b> (or <b>Username</b>)\n` +
        `3. Choose your desired @username\n` +
        `4. Tap <b>Re-scan Username</b> below once updated!`;
    }

    await respondWithCard(ctx, messageText, Markup.inlineKeyboard(actionButtons));
  };

  // Register Usernames Menu listeners & actions
  bot.hears(['🏷️ Usernames', 'Usernames', '/usernames', 'Username', '🏷️ Track Username', '📋 Track All Usernames', '/track', '/username'], handleUsernamesMenu);
  bot.command(['usernames', 'username'], handleUsernamesMenu);
  bot.command('track', handleMyUsernameProfile);
  bot.action('unames_menu', handleUsernamesMenu);
  bot.action('unames_members', handleListMembersDirectory);
  bot.action('unames_admins', handleListAdminsDirectory);
  bot.action('unames_all', handleListAllUsersDirectory);
  bot.action('unames_my_profile', handleMyUsernameProfile);
  bot.action('track_my_username', handleMyUsernameProfile);
  bot.action('track_all_usernames', handleListAllUsersDirectory);

  // ==========================================
  // REQUESTS & ACCESS HUB ENGINE
  // ==========================================

  // MAIN MENU: ⚙️ REQUESTS (Unified Hub for Pending & Accessed Users)
  const handleRequestsMenu = async (ctx) => {
    const profile = await getTelegramProfile(ctx);
    if (!profile.isSuperAdmin) {
      if (ctx.callbackQuery) {
        return ackCb(ctx, '⛔ Only Super Admin can access requests management.', { show_alert: true });
      }
      return ctx.reply('⛔ Access Denied: Only the Super Admin can review access requests.');
    }
    ackCb(ctx);

    const roleCounts = await db.prepare('SELECT role, COUNT(*) as count FROM bot_access GROUP BY role').all();
    let pendingCount = 0;
    let accessedCount = 0;
    let rejectedCount = 0;
    for (const r of (Array.isArray(roleCounts) ? roleCounts : [])) {
      const cnt = Number(r.count || 0);
      if (r.role === 'pending') pendingCount += cnt;
      else if (r.role === 'rejected') rejectedCount += cnt;
      else if (['admin', 'user', 'super_admin'].includes(r.role)) accessedCount += cnt;
    }

    const text =
      `⚙️ <b>REQUESTS &amp; ACCESS MANAGEMENT</b>\n\n\n` +
      `⏳ <b>Pending Requests :</b> (${pendingCount})\n` +
      `✅ <b>Accessed / Approved :</b> (${accessedCount})\n` +
      `🚫 <b>Rejected / Revoked :</b> (${rejectedCount})\n` +
      `<i>Select an option below to manage:</i>`;

    const buttons = [
      [
        Markup.button.callback('⏳', 'req_menu_pending'),
        Markup.button.callback('✅', 'req_menu_accessed'),
        Markup.button.callback('🚫', 'req_menu_rejected')
      ],
      [
        Markup.button.callback('🔄 Refresh', 'req_menu_refresh'),
        Markup.button.callback('🔙 Go Back', ctx.callbackQuery ? 'admin_panel_home' : 'rpt_back_home')
      ]
    ];

    await respondWithCard(ctx, text, Markup.inlineKeyboard(buttons));
  };

  // Sub-Action: Pending Requests
  const handleRequestsPending = async (ctx) => {
    const profile = await getTelegramProfile(ctx);
    if (!profile.isSuperAdmin) {
      if (ctx.callbackQuery) return ctx.answerCbQuery('⛔ Super Admin only.', { show_alert: true });
      return ctx.reply('⛔ Super Admin only.');
    }

    const pending = await db.prepare("SELECT * FROM bot_access WHERE role = 'pending' ORDER BY created_at DESC").all();

    if (pending.length === 0) {
      const text =
        `✅ <b>PENDING ACCESS REQUESTS</b>\n\n` +
        `There are currently <b>NO</b> pending access requests awaiting review.`;

      const buttons = [
        [Markup.button.callback('✅ View Accessed Users', 'req_menu_accessed')],
        [Markup.button.callback('⬅️ Back to Requests Menu', 'req_menu_home')]
      ];

      return respondWithCard(ctx, text, Markup.inlineKeyboard(buttons));
    }

    if (ctx.callbackQuery) await ctx.answerCbQuery();

    await ctx.reply(`📋 <b>Pending Access Requests (${pending.length})</b>:\nReview each applicant below:`, { parse_mode: 'HTML' });

    for (const item of pending) {
      const name = [item.first_name, item.last_name].filter(Boolean).join(' ') || item.username || 'User';
      const username = item.username ? `@${item.username}` : 'No username';

      await ctx.reply(
        `👤 <b>${escapeHtml(name)}</b>\n` +
        `🏷️ ${escapeHtml(username)}\n` +
        `🆔 <code>${item.telegram_id}</code>\n` +
        `📅 Requested: ${new Date(item.created_at).toLocaleString('en-US', { timeZone: 'Africa/Addis_Ababa' })}`,
        {
          parse_mode: 'HTML',
          ...Markup.inlineKeyboard([
            [
              Markup.button.callback('🛡️ Approve Admin', `grant_admin_${item.telegram_id}`),
              Markup.button.callback('👤 Approve Member', `grant_member_${item.telegram_id}`)
            ],
            [
              Markup.button.callback('❌ Reject', `grant_reject_${item.telegram_id}`)
            ]
          ])
        }
      );
    }

    await ctx.reply('⚙️ Navigation:', Markup.inlineKeyboard([[Markup.button.callback('⬅️ Back to Requests Menu', 'req_menu_home')]]));
  };

  // Sub-Action: Accessed / Approved Users
  const handleRequestsAccessed = async (ctx) => {
    const profile = await getTelegramProfile(ctx);
    if (!profile.isSuperAdmin) {
      if (ctx.callbackQuery) return ackCb(ctx, '⛔ Super Admin only.', { show_alert: true });
      return ctx.reply('⛔ Super Admin only.');
    }
    ackCb(ctx);

    const all = await getDirectoryUsers();
    const accessed = all.filter(u => ['super_admin', 'admin', 'member'].includes(u.role));

    let text = `✅ <b>ACCESSED / APPROVED USERS (${accessed.length})</b>\n\n`;

    if (accessed.length === 0) {
      text += `<i>No users currently authorized.</i>`;
    } else {
      accessed.forEach((u, idx) => {
        const roleBadge = u.role === 'super_admin' ? '👑 SUPER ADMIN' : (u.role === 'admin' ? '🛡️ ADMIN' : '👤 MEMBER');
        const tgLink = (u.raw_username && u.username !== 'None') ? ` <a href="https://t.me/${escapeHtml(u.raw_username)}">[Profile]</a>` : '';
        text +=
          `<b>${idx + 1}. Telegram Name:</b> ${escapeHtml(u.telegram_name)}\n` +
          `   <b>Username:</b> ${escapeHtml(u.username)}${tgLink}\n` +
          `   <b>ID:</b> <code>${escapeHtml(u.telegram_id)}</code>\n` +
          `   <b>Role:</b> ${roleBadge}\n` +
          `   <b>Email:</b> <code>${escapeHtml(u.email)}</code>\n\n`;
      });
    }

    const buttons = [
      [
        Markup.button.callback('⏳ Pending Requests', 'req_menu_pending'),
        Markup.button.callback('🔄 Refresh', 'req_menu_accessed')
      ],
      [
        Markup.button.callback('⬅️ Back to Requests Menu', 'req_menu_home')
      ]
    ];

    await respondWithCard(ctx, text, Markup.inlineKeyboard(buttons));
  };

  // Sub-Action: Rejected Users
  const handleRequestsRejected = async (ctx) => {
    const profile = await getTelegramProfile(ctx);
    if (!profile.isSuperAdmin) {
      if (ctx.callbackQuery) return ackCb(ctx, '⛔ Super Admin only.', { show_alert: true });
      return ctx.reply('⛔ Super Admin only.');
    }
    ackCb(ctx);

    const rejected = await db.prepare("SELECT * FROM bot_access WHERE role = 'rejected' ORDER BY updated_at DESC").all();

    let text = `🚫 <b>REJECTED / ACCESS REVOKED (${rejected.length})</b>\n\n`;

    if (rejected.length === 0) {
      text += `<i>No users in rejected status.</i>`;
    } else {
      rejected.forEach((u, idx) => {
        const name = [u.first_name, u.last_name].filter(Boolean).join(' ') || u.username || 'User';
        const uName = u.username ? `@${u.username}` : 'None';
        text +=
          `<b>${idx + 1}. Telegram Name:</b> ${escapeHtml(name)}\n` +
          `   <b>Username:</b> ${escapeHtml(uName)}\n` +
          `   <b>ID:</b> <code>${u.telegram_id}</code>\n\n`;
      });
    }

    const buttons = [
      [
        Markup.button.callback('⏳ Pending Requests', 'req_menu_pending'),
        Markup.button.callback('✅ Accessed Users', 'req_menu_accessed')
      ],
      [
        Markup.button.callback('⬅️ Back to Requests Menu', 'req_menu_home')
      ]
    ];

    await respondWithCard(ctx, text, Markup.inlineKeyboard(buttons));
  };

  // Register Requests Menu listeners & actions
  bot.hears(['⚙️ Requests', 'Requests', '/requests', '⚙️ Access Requests', '📋 Pending Approvals'], handleRequestsMenu);
  bot.command('requests', handleRequestsMenu);
  bot.action('req_menu_home', handleRequestsMenu);
  bot.action('req_menu_refresh', handleRequestsMenu);
  bot.action('req_menu_pending', handleRequestsPending);
  bot.action('req_menu_accessed', handleRequestsAccessed);
  bot.action('req_menu_rejected', handleRequestsRejected);

  // Direct Command: /post <text>
  bot.command('post', async (ctx) => {
    const profile = await getTelegramProfile(ctx);
    if (!profile.canPost) {
      return ctx.reply('⛔ Access Denied: Only Admins and Super Admin can post messages.');
    }

    const text = ctx.message.text.replace(/^\/post\s*/i, '').trim();
    if (!text) {
      userStates.set(ctx.from.id.toString(), { action: 'awaiting_chat_post' });
      return ctx.reply('💬 Please send the message you want to post to the live chat:', getCancelKeyboard());
    }

    await publishChatMessage(profile, ctx, text);
    ctx.reply(`✅ Message posted to live chat!\n\n"${escapeHtml(text)}"`, {
      parse_mode: 'HTML',
      ...getAdminKeyboard(profile.isSuperAdmin)
    });
  });

  // Direct Command: /announce <text>
  bot.command('announce', async (ctx) => {
    const profile = await getTelegramProfile(ctx);
    if (!profile.canPost) {
      return ctx.reply('⛔ Access Denied: Only Admins and Super Admin can post announcements.');
    }

    const text = ctx.message.text.replace(/^\/announce\s*/i, '').trim();
    if (!text) {
      userStates.set(ctx.from.id.toString(), { action: 'awaiting_announcement' });
      return ctx.reply('📢 Please send the announcement text to broadcast:', getCancelKeyboard());
    }

    await publishAnnouncementMessage(profile, ctx, text);
    ctx.reply(`📢 Official announcement broadcasted to website!\n\n"${escapeHtml(text)}"`, {
      parse_mode: 'HTML',
      ...getAdminKeyboard(profile.isSuperAdmin)
    });
  });

  // Direct Command & Button: 📊 Financial Summary
  const handleFinancialSummary = async (ctx) => {
    const profile = await getTelegramProfile(ctx);
    if (!profile.isAdmin) {
      if (ctx.callbackQuery) return ackCb(ctx, '⛔ Access Denied: Only Admins can view the full financial summary.', { show_alert: true });
      return ctx.reply('⛔ Access Denied: Only Admins can view the full financial summary.', getMainKeyboard(profile));
    }
    const isFromCb = Boolean(ctx.callbackQuery);
    ackCb(ctx);
    try {
      const totals = await botNotifier.calculateFinancialTotals(db);
      const text = botNotifier.formatFinancialSummaryText(totals);
      if (isFromCb) {
        return respondWithCard(
          ctx,
          text,
          Markup.inlineKeyboard([[Markup.button.callback('🔙 Go Back', 'admin_panel_home')]])
        );
      }
      return ctx.reply(text, {
        parse_mode: 'HTML',
        ...Markup.inlineKeyboard([[Markup.button.callback('🔙 Go Back', 'rpt_back_home')]])
      });
    } catch (err) {
      return ctx.reply('⚠️ Error generating financial summary: ' + err.message, getMainKeyboard(profile));
    }
  };

  bot.hears(['📊 Financial Review', 'Financial Review', '📊 Financial Summary', 'Financial Summary', '/finance', '/financialsummary', '/review'], handleFinancialSummary);
  bot.command(['finance', 'financialsummary', 'review'], handleFinancialSummary);

  // Direct Command & Button: 🌐 Open Website (opens external browser / Chrome, never Telegram WebApp)
  const handleOpenWebsite = async (ctx) => {
    const text =
      `🌐 <b>F.R.I.E.N.D.S WEBSITE</b>\n\n` +
      `Tap a button below to open in Chrome\n` +
      `🔗 URL: <a href="${WEBSITE_URL}">${WEBSITE_URL}</a>`;

    const inlineBtn = Markup.inlineKeyboard([
      [Markup.button.url('🚀 Open in Chrome', WEBSITE_URL)]
    ]);

    return ctx.reply(text, {
      parse_mode: 'HTML',
      disable_web_page_preview: true,
      ...inlineBtn
    });
  };

  bot.hears(['🌐 Open Website', 'Open Website', '/website', '/site', 'website'], handleOpenWebsite);
  bot.command(['website', 'site'], handleOpenWebsite);

  // Direct Command: /trackusers (Available to all admins)
  bot.command('trackusers', async (ctx) => {
    const profile = await getTelegramProfile(ctx);
    if (!profile.isAdmin) {
      return ctx.reply('⛔ Access Denied: Only Admins can view all member usernames.');
    }
    return handleListAllUsersDirectory(ctx);
  });

  // ==========================================
  // SUPER ADMIN: ADMIN & ROLE MANAGEMENT ENGINE
  // ==========================================

  // Universal helper to apply role updates, promotions, demotions, and deletions
  const applyRoleChange = async ({ targetInput, newRole, adminProfile, ctx }) => {
    if (!targetInput) {
      return { success: false, message: '⚠️ Target username or Telegram ID is required.' };
    }

    const cleanTarget = targetInput.trim().replace(/^@/, '');
    const isNumericId = /^\d+$/.test(cleanTarget);
    const superAdminChatId = process.env.ADMIN_CHAT_ID ? process.env.ADMIN_CHAT_ID.toString() : '';

    // Safety: Protect Super Admin from demotion / removal
    if (isNumericId && superAdminChatId && cleanTarget === superAdminChatId) {
      return { success: false, message: '⛔ Cannot modify the Super Admin account.' };
    }

    const roleNormalized = (newRole || 'admin').toLowerCase();
    const validRoles = ['admin', 'user', 'member', 'pending', 'rejected', 'remove', 'delete'];
    if (!validRoles.includes(roleNormalized)) {
      return {
        success: false,
        message: `⚠️ Invalid role "<b>${escapeHtml(newRole)}</b>". Supported roles: <code>admin</code>, <code>user</code> (member), <code>pending</code>, <code>rejected</code>, <code>remove</code>.`
      };
    }

    const assignedRole = (roleNormalized === 'member') ? 'user' : roleNormalized;

    // 1. Find in bot_access
    let access = null;
    if (isNumericId) {
      access = await db.prepare('SELECT * FROM bot_access WHERE telegram_id = ?').get(cleanTarget);
    }
    if (!access) {
      access = await db.prepare('SELECT * FROM bot_access WHERE LOWER(username) = LOWER(?)').get(cleanTarget);
    }

    // 2. Find in users table
    let user = null;
    if (isNumericId) {
      user = await db.prepare('SELECT * FROM users WHERE telegram_id = ?').get(cleanTarget);
    }
    if (!user) {
      user = await db.prepare('SELECT * FROM users WHERE LOWER(telegram_username) = LOWER(?) OR LOWER(telegram_username) = LOWER(?)').get(`@${cleanTarget}`, cleanTarget);
    }

    if (access && access.role === 'super_admin') {
      return { success: false, message: '⛔ Cannot modify a Super Admin account.' };
    }
    if (user && user.role === 'super_admin') {
      return { success: false, message: '⛔ Cannot modify a Super Admin account.' };
    }

    // A) REMOVE / DELETE ACTION
    if (assignedRole === 'remove' || assignedRole === 'delete') {
      const targetTgId = access?.telegram_id || (isNumericId ? cleanTarget : null);
      if (access) {
        await db.prepare('DELETE FROM bot_access WHERE id = ?').run(access.id);
      } else if (targetTgId) {
        await db.prepare('DELETE FROM bot_access WHERE telegram_id = ?').run(targetTgId);
      }
      if (targetTgId) {
        await db.prepare('UPDATE users SET telegram_id = NULL WHERE telegram_id = ?').run(targetTgId);
        invalidateTgCache(targetTgId);
      }
      if (user && user.role === 'admin') {
        await db.prepare("UPDATE users SET role = 'authorized' WHERE id = ?").run(user.id);
      }

      logAction(adminProfile.user?.id || null, 'TG_ADMIN_REMOVE', `Super Admin removed ${cleanTarget} from bot permissions`);

      // Notify target user if valid telegram ID
      if (targetTgId && /^\d+$/.test(targetTgId)) {
        try {
          await bot.telegram.sendMessage(
            targetTgId,
            `⛔ <b>BOT ACCESS REVOKED</b>\n\nYour access to the F.R.I.E.N.D.S bot has been removed by the Super Admin.`,
            { parse_mode: 'HTML' }
          );
        } catch (e) { }
      }

      return {
        success: true,
        message:
          `🗑️ <b>USER REMOVED FROM BOT</b>\n\n` +
          `Target: <code>${escapeHtml(cleanTarget)}</code>\n` +
          `Status: Completely purged from bot permissions.`
      };
    }

    // B) ASSIGN OR UPDATE ROLE
    let targetTgId = access?.telegram_id || (isNumericId ? cleanTarget : null);
    const targetName = access
      ? ([access.first_name, access.last_name].filter(Boolean).join(' ') || access.username || cleanTarget)
      : (user ? (user.nickname || user.email) : cleanTarget);

    if (access) {
      await db.prepare('UPDATE bot_access SET role = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?').run(assignedRole, access.id);
    } else {
      const tempTgId = isNumericId ? cleanTarget : `pending_user_${cleanTarget.toLowerCase()}`;
      await db.prepare('INSERT INTO bot_access (telegram_id, username, role) VALUES (?, ?, ?)').run(
        tempTgId,
        cleanTarget,
        assignedRole
      );
      targetTgId = tempTgId;
    }
    if (targetTgId) invalidateTgCache(targetTgId);

    // Synchronize with users table if web user is linked
    if (user) {
      const newWebRole = (assignedRole === 'admin') ? 'admin' : 'authorized';
      await db.prepare('UPDATE users SET role = ? WHERE id = ?').run(newWebRole, user.id);
    }

    logAction(adminProfile.user?.id || null, 'TG_ROLE_SET', `Super Admin assigned ${assignedRole.toUpperCase()} to ${targetName} (${cleanTarget})`);

    // Notify target user on Telegram if messageable numeric ID
    if (targetTgId && /^\d+$/.test(targetTgId)) {
      try {
        if (assignedRole === 'admin') {
          await bot.telegram.sendMessage(
            targetTgId,
            `🎉 <b>ACCESS LEVEL UPDATED!</b>\n\n` +
            `🛡️ You have been granted <b>ADMIN</b> access to the F.R.I.E.N.D.S bot by the Super Admin!\n\n` +
            `You can now post to the live chat, broadcast announcements, and upload to the gallery.\n\n` +
            `👇 <i>Use your refreshed menu below:</i>`,
            { parse_mode: 'HTML', ...getAdminKeyboard(false) }
          );
        } else if (assignedRole === 'user') {
          await bot.telegram.sendMessage(
            targetTgId,
            `ℹ️ <b>ACCESS LEVEL UPDATED</b>\n\n` +
            `👤 Your bot role has been set to <b>MEMBER</b> (View-Only) by the Super Admin.\n\n` +
            `You can view messages and check savings.`,
            { parse_mode: 'HTML', ...getMemberKeyboard() }
          );
        } else if (assignedRole === 'rejected') {
          await bot.telegram.sendMessage(
            targetTgId,
            `⛔ <b>ACCESS RESTRICTED</b>\n\nYour request/access to the F.R.I.E.N.D.S bot has been declined/revoked by the Super Admin.`,
            { parse_mode: 'HTML' }
          );
        }
      } catch (e) {
        console.warn(`Could not send direct notification to ${targetTgId}:`, e.message);
      }
    }

    const roleBadges = {
      admin: '🛡️ ADMIN (Full Posting & Viewing Privileges)',
      user: '👤 MEMBER (View-Only Access)',
      pending: '⏳ PENDING (Awaiting Approval)',
      rejected: '🚫 REJECTED / ACCESS REVOKED'
    };

    return {
      success: true,
      message:
        `✅ <b>ROLE CONFIGURED SUCCESSFULLY</b>\n\n` +
        `👤 User: <b>${escapeHtml(targetName)}</b>\n` +
        `🏷️ Target: <code>${escapeHtml(cleanTarget)}</code>\n` +
        `🛡️ Assigned Role: <b>${roleBadges[assignedRole] || assignedRole.toUpperCase()}</b>\n` +
        `📅 Updated: ${new Date().toLocaleTimeString('en-US', { timeZone: 'Africa/Addis_Ababa' })}`
    };
  };

  // SUPER ADMIN DASHBOARD
  const handleAdminDashboard = async (ctx) => {
    const profile = await getTelegramProfile(ctx);
    if (!profile.isSuperAdmin) {
      if (ctx.callbackQuery) {
        return ackCb(ctx, '⛔ Only Super Admin can manage admins and roles.', { show_alert: true });
      }
      return ctx.reply('⛔ Access Denied: Only Super Admin can manage bot admins and member roles.');
    }
    ackCb(ctx);

    const allBotRows = await db.prepare('SELECT telegram_id, first_name, last_name, username, role, updated_at FROM bot_access ORDER BY updated_at DESC').all();
    const admins = allBotRows.filter(r => r.role === 'admin');
    const membersCount = allBotRows.filter(r => r.role === 'user').length;
    const pendingCount = allBotRows.filter(r => r.role === 'pending').length;
    const totalCount = allBotRows.length;

    const text =
      `🛡️ <b>SUPER ADMIN - ADMIN & ROLE MANAGEMENT</b>\n\n` +
      `📊 <b>System Overview:</b>\n` +
      `• 👑 Super Admin: <b>1</b>\n` +
      `• 🛡️ Active Admins: <b>${admins.length}</b>\n` +
      `• 👤 Approved Members: <b>${membersCount}</b>\n` +
      `• ⏳ Pending Requests: <b>${pendingCount}</b>\n` +
      `• 👥 Total Bot Records: <b>${totalCount}</b>\n\n` +
      `Manage your administration team and bot member roles below:`;

    const buttons = [
      [
        Markup.button.callback('📋 View & Manage Admins', 'admin_mgr_list_admins'),
        Markup.button.callback('➕ Add / Promote Admin', 'admin_mgr_add_start')
      ],
      [
        Markup.button.callback('👥 All Bot Users & Roles', 'admin_mgr_list_all'),
        Markup.button.callback('⚙️ Pending Requests', 'admin_mgr_pending')
      ],
      [
        Markup.button.callback('🔄 Refresh Dashboard', 'admin_mgr_refresh'),
        Markup.button.callback('🔙 Go Back', ctx.callbackQuery ? 'admin_panel_home' : 'rpt_back_home')
      ]
    ];

    await respondWithCard(ctx, text, Markup.inlineKeyboard(buttons));
  };

  // LIST & MANAGE ADMINS
  const handleListAdmins = async (ctx) => {
    const profile = await getTelegramProfile(ctx);
    if (!profile.isSuperAdmin) {
      return ctx.answerCbQuery ? ctx.answerCbQuery('⛔ Super Admin only.', { show_alert: true }) : ctx.reply('⛔ Super Admin only.');
    }

    const admins = await db.prepare("SELECT * FROM bot_access WHERE role = 'admin' ORDER BY updated_at DESC").all();

    if (admins.length === 0) {
      const text =
        `🛡️ <b>ADMIN MANAGEMENT</b>\n\n` +
        `ℹ️ <i>There are currently no additional admins registered on the bot.</i>\n\n` +
        `You can add or promote an admin at any time by clicking <b>➕ Add / Promote Admin</b> below or using <code>/addadmin @username</code>.`;

      const buttons = [
        [Markup.button.callback('➕ Add / Promote Admin', 'admin_mgr_add_start')],
        [Markup.button.callback('⬅️ Back to Dashboard', 'admin_mgr_dashboard')]
      ];

      return respondWithCard(ctx, text, Markup.inlineKeyboard(buttons));
    }

    if (ctx.callbackQuery) {
      await ctx.answerCbQuery();
    }

    await ctx.reply(`🛡️ <b>ACTIVE BOT ADMINS (${admins.length})</b>\n\nSelect an admin below to manage, demote, or change their role:`, {
      parse_mode: 'HTML',
      ...Markup.inlineKeyboard([
        [
          Markup.button.callback('➕ Add Another Admin', 'admin_mgr_add_start'),
          Markup.button.callback('⬅️ Back to Dashboard', 'admin_mgr_dashboard')
        ]
      ])
    });

    for (const a of admins) {
      const name = [a.first_name, a.last_name].filter(Boolean).join(' ') || a.username || 'Admin';
      const username = a.username ? `@${a.username}` : 'No @username';
      const tgLink = a.username ? ` <a href="https://t.me/${a.username}">[Chat]</a>` : '';
      const updatedDate = a.updated_at ? new Date(a.updated_at).toLocaleString('en-US', { timeZone: 'Africa/Addis_Ababa' }) : 'N/A';

      const adminCard =
        `🛡️ <b>${escapeHtml(name)}</b>\n` +
        `🏷️ ${escapeHtml(username)}${tgLink}\n` +
        `🆔 ID: <code>${a.telegram_id}</code>\n` +
        `📅 Last Updated: ${updatedDate}\n` +
        `🔒 Role: <b>ADMIN</b>`;

      const actionButtons = [
        [
          Markup.button.callback('👤 Demote to Member', `admin_act_demote_${a.telegram_id}`),
          Markup.button.callback('🚫 Revoke Access', `admin_act_revoke_${a.telegram_id}`)
        ],
        [
          Markup.button.callback('✏️ Set Required Role', `admin_act_rolesel_${a.telegram_id}`),
          Markup.button.callback('🗑️ Remove from Bot', `admin_act_delete_${a.telegram_id}`)
        ]
      ];

      await ctx.reply(adminCard, {
        parse_mode: 'HTML',
        ...Markup.inlineKeyboard(actionButtons)
      });
    }
  };

  // LIST ALL USERS & ROLES
  const handleListAllUsers = async (ctx) => {
    const profile = await getTelegramProfile(ctx);
    if (!profile.isSuperAdmin) {
      return ctx.answerCbQuery ? ctx.answerCbQuery('⛔ Super Admin only.', { show_alert: true }) : ctx.reply('⛔ Super Admin only.');
    }

    const allUsers = await db.prepare("SELECT * FROM bot_access ORDER BY role ASC, updated_at DESC LIMIT 30").all();

    let text = `👥 <b>ALL BOT USERS & ASSIGNED ROLES (${allUsers.length})</b>\n\n`;

    const roleIcons = {
      super_admin: '👑 SUPER',
      admin: '🛡️ ADMIN',
      user: '👤 MEMBER',
      pending: '⏳ PENDING',
      rejected: '🚫 REVOKED'
    };

    allUsers.forEach((u, i) => {
      const name = [u.first_name, u.last_name].filter(Boolean).join(' ') || u.username || 'User';
      const tgUser = u.username ? `@${u.username}` : '<i>No username</i>';
      const badge = roleIcons[u.role] || u.role.toUpperCase();
      text += `<b>${i + 1}. ${escapeHtml(name)}</b> [${badge}]\n` +
        `   🏷️ ${tgUser} | 🆔 <code>${u.telegram_id}</code>\n\n`;
    });

    const buttons = [
      [
        Markup.button.callback('➕ Add / Configure Admin', 'admin_mgr_add_start'),
        Markup.button.callback('📋 Manage Admins', 'admin_mgr_list_admins')
      ],
      [
        Markup.button.callback('⬅️ Back to Dashboard', 'admin_mgr_dashboard')
      ]
    ];

    await respondWithCard(ctx, text, Markup.inlineKeyboard(buttons));
  };

  // Register Keyboard Hears for Super Admin
  bot.hears(['🛡️ Manage Admins', '👥 Manage Admins', '/admins', '/manageadmins'], handleAdminDashboard);

  // Direct Command: /admins or /manageadmins
  bot.command(['admins', 'manageadmins'], handleAdminDashboard);

  // Direct Command: /addadmin <target> [role]
  bot.command('addadmin', async (ctx) => {
    const profile = await getTelegramProfile(ctx);
    if (!profile.isSuperAdmin) {
      return ctx.reply('⛔ Only Super Admin can add or assign admin roles.');
    }
    const parts = ctx.message.text.trim().split(/\s+/);
    if (parts.length < 2) {
      return ctx.reply(
        '⚠️ <b>Usage:</b> <code>/addadmin &lt;@username|telegram_id&gt; [admin|user]</code>\n\n' +
        'Example: <code>/addadmin @alex admin</code>\n' +
        'Example: <code>/addadmin 123456789 admin</code>',
        { parse_mode: 'HTML' }
      );
    }
    const target = parts[1];
    const role = parts[2] || 'admin';
    const result = await applyRoleChange({ targetInput: target, newRole: role, adminProfile: profile, ctx });
    await ctx.reply(result.message, {
      parse_mode: 'HTML',
      ...Markup.inlineKeyboard([
        [
          Markup.button.callback('📋 View All Admins', 'admin_mgr_list_admins'),
          Markup.button.callback('🛡️ Admin Dashboard', 'admin_mgr_dashboard')
        ]
      ])
    });
  });

  // Direct Command: /removeadmin <target>
  bot.command('removeadmin', async (ctx) => {
    const profile = await getTelegramProfile(ctx);
    if (!profile.isSuperAdmin) {
      return ctx.reply('⛔ Only Super Admin can remove admins.');
    }
    const parts = ctx.message.text.trim().split(/\s+/);
    if (parts.length < 2) {
      return ctx.reply('⚠️ <b>Usage:</b> <code>/removeadmin &lt;@username|telegram_id&gt;</code>', { parse_mode: 'HTML' });
    }
    const target = parts[1];
    const result = await applyRoleChange({ targetInput: target, newRole: 'user', adminProfile: profile, ctx });
    await ctx.reply(result.message, {
      parse_mode: 'HTML',
      ...Markup.inlineKeyboard([
        [
          Markup.button.callback('📋 View All Admins', 'admin_mgr_list_admins'),
          Markup.button.callback('🛡️ Admin Dashboard', 'admin_mgr_dashboard')
        ]
      ])
    });
  });

  // Direct Command: /setrole <target> <role>
  bot.command('setrole', async (ctx) => {
    const profile = await getTelegramProfile(ctx);
    if (!profile.isSuperAdmin) {
      return ctx.reply('⛔ Only Super Admin can assign roles.');
    }
    const parts = ctx.message.text.trim().split(/\s+/);
    if (parts.length < 3) {
      return ctx.reply(
        '⚠️ <b>Usage:</b> <code>/setrole &lt;@username|telegram_id&gt; &lt;admin|user|pending|rejected|remove&gt;</code>\n\n' +
        'Example: <code>/setrole @alex admin</code>\n' +
        'Example: <code>/setrole @alex user</code>',
        { parse_mode: 'HTML' }
      );
    }
    const target = parts[1];
    const role = parts[2];
    const result = await applyRoleChange({ targetInput: target, newRole: role, adminProfile: profile, ctx });
    await ctx.reply(result.message, {
      parse_mode: 'HTML',
      ...Markup.inlineKeyboard([
        [
          Markup.button.callback('📋 View All Admins', 'admin_mgr_list_admins'),
          Markup.button.callback('🛡️ Admin Dashboard', 'admin_mgr_dashboard')
        ]
      ])
    });
  });

  // Direct Command: /removeuser <target>
  bot.command('removeuser', async (ctx) => {
    const profile = await getTelegramProfile(ctx);
    if (!profile.isSuperAdmin) {
      return ctx.reply('⛔ Only Super Admin can remove users.');
    }
    const parts = ctx.message.text.trim().split(/\s+/);
    if (parts.length < 2) {
      return ctx.reply('⚠️ <b>Usage:</b> <code>/removeuser &lt;@username|telegram_id&gt;</code>', { parse_mode: 'HTML' });
    }
    const target = parts[1];
    const result = await applyRoleChange({ targetInput: target, newRole: 'remove', adminProfile: profile, ctx });
    await ctx.reply(result.message, { parse_mode: 'HTML' });
  });

  // Direct Command: /approve <tgId> <admin|user>
  bot.command('approve', async (ctx) => {
    const profile = await getTelegramProfile(ctx);
    if (!profile.isSuperAdmin) {
      return ctx.reply('⛔ Only Super Admin can approve users.');
    }
    const parts = ctx.message.text.split(' ');
    if (parts.length < 2) {
      return ctx.reply('Usage: /approve <telegram_id> [admin|user]');
    }
    const targetTgId = parts[1].trim();
    const assignedRole = (parts[2] && parts[2].toLowerCase() === 'user') ? 'user' : 'admin';
    const result = await applyRoleChange({ targetInput: targetTgId, newRole: assignedRole, adminProfile: profile, ctx });
    ctx.reply(result.message, { parse_mode: 'HTML' });
  });

  // Direct Command: /reject <tgId>
  bot.command('reject', async (ctx) => {
    const profile = await getTelegramProfile(ctx);
    if (!profile.isSuperAdmin) {
      return ctx.reply('⛔ Only Super Admin can reject users.');
    }
    const parts = ctx.message.text.split(' ');
    if (parts.length < 2) return ctx.reply('Usage: /reject <telegram_id>');
    const targetTgId = parts[1].trim();
    const result = await applyRoleChange({ targetInput: targetTgId, newRole: 'rejected', adminProfile: profile, ctx });
    ctx.reply(result.message, { parse_mode: 'HTML' });
  });

  // Action Callbacks for Admin Manager
  bot.action('admin_mgr_dashboard', handleAdminDashboard);
  bot.action('admin_mgr_refresh', handleAdminDashboard);
  bot.action('admin_mgr_list_admins', handleListAdmins);
  bot.action('admin_mgr_list_all', handleListAllUsers);

  bot.action('admin_mgr_pending', async (ctx) => {
    if (ctx.callbackQuery) await ctx.answerCbQuery();
    const profile = await getTelegramProfile(ctx);
    if (!profile.isSuperAdmin) return ctx.reply('⛔ Super Admin only.');
    const pending = await db.prepare("SELECT * FROM bot_access WHERE role = 'pending' ORDER BY created_at DESC").all();
    if (pending.length === 0) {
      return ctx.reply('✅ There are currently NO pending access requests.', getAdminKeyboard(true));
    }
    for (const item of pending) {
      const name = [item.first_name, item.last_name].filter(Boolean).join(' ') || item.username || 'User';
      const username = item.username ? `@${item.username}` : 'No username';
      await ctx.reply(
        `👤 <b>${escapeHtml(name)}</b>\n` +
        `🏷️ ${escapeHtml(username)}\n` +
        `🆔 <code>${item.telegram_id}</code>\n` +
        `📅 Requested: ${new Date(item.created_at).toLocaleString('en-US', { timeZone: 'Africa/Addis_Ababa' })}`,
        {
          parse_mode: 'HTML',
          ...Markup.inlineKeyboard([
            [
              Markup.button.callback('🛡️ Approve Admin', `grant_admin_${item.telegram_id}`),
              Markup.button.callback('👤 Approve Member', `grant_member_${item.telegram_id}`)
            ],
            [
              Markup.button.callback('❌ Reject', `grant_reject_${item.telegram_id}`)
            ]
          ])
        }
      );
    }
  });

  bot.action('admin_mgr_add_start', async (ctx) => {
    const profile = await getTelegramProfile(ctx);
    if (!profile.isSuperAdmin) {
      return ctx.answerCbQuery('⛔ Super Admin only.', { show_alert: true });
    }
    userStates.set(ctx.from.id.toString(), { action: 'awaiting_add_admin_target' });
    if (ctx.callbackQuery) await ctx.answerCbQuery();
    await ctx.reply(
      `➕ <b>ADD OR CONFIGURE ADMIN</b>\n\n` +
      `Please reply with the Telegram <b>@username</b> (e.g. <code>@username</code>) or <b>Telegram ID</b> (e.g. <code>123456789</code>):\n\n` +
      `<i>(Or tap Cancel below to exit)</i>`,
      {
        parse_mode: 'HTML',
        ...Markup.inlineKeyboard([
          [Markup.button.callback('❌ Cancel', 'admin_mgr_cancel')]
        ])
      }
    );
  });

  bot.action('admin_mgr_cancel', async (ctx) => {
    userStates.delete(ctx.from.id.toString());
    if (ctx.callbackQuery) {
      await ctx.answerCbQuery('Cancelled');
      await ctx.editMessageText('❌ Operation cancelled.');
    }
  });

  bot.action(/^admin_act_demote_(\S+)$/, async (ctx) => {
    const profile = await getTelegramProfile(ctx);
    if (!profile.isSuperAdmin) return ctx.answerCbQuery('⛔ Super Admin only.', { show_alert: true });
    const target = ctx.match[1];
    const result = await applyRoleChange({ targetInput: target, newRole: 'user', adminProfile: profile, ctx });
    await ctx.answerCbQuery('Demoted to Member');
    await ctx.editMessageText(result.message, { parse_mode: 'HTML' });
  });

  bot.action(/^admin_act_revoke_(\S+)$/, async (ctx) => {
    const profile = await getTelegramProfile(ctx);
    if (!profile.isSuperAdmin) return ctx.answerCbQuery('⛔ Super Admin only.', { show_alert: true });
    const target = ctx.match[1];
    const result = await applyRoleChange({ targetInput: target, newRole: 'rejected', adminProfile: profile, ctx });
    await ctx.answerCbQuery('Access Revoked');
    await ctx.editMessageText(result.message, { parse_mode: 'HTML' });
  });

  bot.action(/^admin_act_delete_(\S+)$/, async (ctx) => {
    const profile = await getTelegramProfile(ctx);
    if (!profile.isSuperAdmin) return ctx.answerCbQuery('⛔ Super Admin only.', { show_alert: true });
    const target = ctx.match[1];
    const result = await applyRoleChange({ targetInput: target, newRole: 'remove', adminProfile: profile, ctx });
    await ctx.answerCbQuery('Removed from Bot');
    await ctx.editMessageText(result.message, { parse_mode: 'HTML' });
  });

  bot.action(/^admin_act_rolesel_(\S+)$/, async (ctx) => {
    const profile = await getTelegramProfile(ctx);
    if (!profile.isSuperAdmin) return ctx.answerCbQuery('⛔ Super Admin only.', { show_alert: true });
    const target = ctx.match[1];
    await ctx.answerCbQuery();
    await ctx.editMessageText(
      `🎯 <b>SET REQUIRED ROLE FOR USER</b>\n\nTarget: <code>${escapeHtml(target)}</code>\n\nChoose the required role to assign:`,
      {
        parse_mode: 'HTML',
        ...Markup.inlineKeyboard([
          [
            Markup.button.callback('🛡️ Admin (Full Access)', `admin_assign_admin_${target}`),
            Markup.button.callback('👤 Member (View Only)', `admin_assign_user_${target}`)
          ],
          [
            Markup.button.callback('⏳ Pending', `admin_assign_pending_${target}`),
            Markup.button.callback('🚫 Revoked', `admin_assign_rejected_${target}`)
          ],
          [
            Markup.button.callback('🗑️ Remove / Delete', `admin_assign_remove_${target}`),
            Markup.button.callback('⬅️ Cancel', 'admin_mgr_list_admins')
          ]
        ])
      }
    );
  });

  bot.action(/^admin_assign_(admin|user|pending|rejected|remove)_(.+)$/, async (ctx) => {
    const profile = await getTelegramProfile(ctx);
    if (!profile.isSuperAdmin) return ctx.answerCbQuery('⛔ Super Admin only.', { show_alert: true });
    const newRole = ctx.match[1];
    const target = ctx.match[2];
    const result = await applyRoleChange({ targetInput: target, newRole, adminProfile: profile, ctx });
    await ctx.answerCbQuery('Role updated!');
    await ctx.editMessageText(result.message, {
      parse_mode: 'HTML',
      ...Markup.inlineKeyboard([
        [
          Markup.button.callback('📋 View All Admins', 'admin_mgr_list_admins'),
          Markup.button.callback('🛡️ Admin Dashboard', 'admin_mgr_dashboard')
        ]
      ])
    });
  });

  // Account Linking: /login <email> <password>
  bot.command('login', async (ctx) => {
    const parts = ctx.message.text.split(' ');
    if (parts.length < 3) {
      return ctx.reply('⚠️ Usage: /login <email> <password>\nExample: /login admin@example.com mySecretPass');
    }
    const email = parts[1].trim().toLowerCase();
    const password = parts.slice(2).join(' ').trim();

    try {
      const user = await db.prepare('SELECT * FROM users WHERE LOWER(email) = ?').get(email);
      if (!user || !bcrypt.compareSync(password, user.password)) {
        return ctx.reply('❌ Invalid credentials. Please check your email and password.');
      }

      const tgId = ctx.from.id.toString();
      await db.prepare('UPDATE users SET telegram_id = ? WHERE id = ?').run(tgId, user.id);
      await db.prepare("INSERT INTO bot_access (telegram_id, role, user_id) VALUES (?, ?, ?) ON CONFLICT(telegram_id) DO UPDATE SET role = ?, user_id = ?, updated_at = CURRENT_TIMESTAMP").run(
        tgId, user.role, user.id, user.role, user.id
      );
      invalidateTgCache(tgId);

      const isAdmin = ['admin', 'super_admin'].includes(user.role);
      const isSuper = user.role === 'super_admin';

      ctx.reply(
        `✅ <b>Login Successful!</b>\n\n` +
        `👤 <b>Identity:</b> ${escapeHtml(user.nickname || user.email)}\n` +
        `🛡️ <b>Role:</b> ${user.role.toUpperCase()}\n` +
        `🔓 <b>Posting Privileges:</b> ${isAdmin ? 'GRANTED' : 'RESTRICTED (View-Only)'}`,
        {
          parse_mode: 'HTML',
          ...(isAdmin ? getAdminKeyboard(isSuper) : getMemberKeyboard())
        }
      );
      logAction(user.id, 'TG_ADMIN_LOGIN', `Linked Telegram ID ${tgId} with role ${user.role}`);
    } catch (e) {
      ctx.reply('⚠️ Error during login: ' + e.message);
    }
  });

  // Account Unlink: /logout
  bot.command('logout', async (ctx) => {
    const tgId = ctx.from?.id?.toString();
    await db.prepare('UPDATE users SET telegram_id = NULL WHERE telegram_id = ?').run(tgId);
    await db.prepare('UPDATE savings_members SET telegram_id = NULL WHERE telegram_id = ?').run(tgId);
    await db.prepare("UPDATE bot_access SET user_id = NULL WHERE telegram_id = ?").run(tgId);
    invalidateTgCache(tgId);
    ctx.reply('🔓 You have unlinked your Telegram account from the platform.');
  });

  // ==========================================
  // MENU-DRIVEN MEMBER SELF-SERVICE, REPORTS & ADMIN PANEL
  // ==========================================
  const resolveBoundForCtx = async (ctx) => {
    const tgId = ctx.from?.id?.toString();
    const cachedBound = tgId ? tgBoundCache.get(tgId) : null;
    const hasFreshBound = Boolean(cachedBound && (Date.now() - cachedBound.ts) < PROFILE_CACHE_TTL_MS);

    const [profile, freshBound] = await Promise.all([
      getTelegramProfile(ctx),
      hasFreshBound
        ? Promise.resolve(cachedBound.bound)
        : (tgId ? weeklyTracker.resolveBoundMemberByTelegramId(db, tgId) : Promise.resolve(null))
    ]);

    if (tgId && !hasFreshBound) {
      tgBoundCache.set(tgId, { bound: freshBound, ts: Date.now() });
    }
    const keyboard = getMainKeyboard(profile);
    return { profile, bound: freshBound, keyboard };
  };

  // 1. 📊 My Account (merges Balance + Status)
  bot.hears(['📊 My Account', 'My Account'], async (ctx) => {
    const { bound, keyboard } = await resolveBoundForCtx(ctx);
    await memberFeatures.handleMyAccount(ctx, { db, bound, keyboard });
  });

  // 2. 🧾 Report (unified inline selector for This Month, This Year, Full History, PDF & CSV; also refreshes old My Progress button)
  bot.hears(['🧾 Report', 'Report', '🧾 Documents', 'Documents'], async (ctx) => {
    const { profile, bound } = await resolveBoundForCtx(ctx);
    await memberFeatures.handleReportMenu(ctx, { db, bound, profile });
  });

  bot.hears(['📈 My Progress', 'My Progress'], async (ctx) => {
    const { profile, bound, keyboard } = await resolveBoundForCtx(ctx);
    await ctx.reply('🧾 Progress reports are now inside <b>🧾 Report</b> (menu updated):', { parse_mode: 'HTML', ...keyboard });
    await memberFeatures.handleReportMenu(ctx, { db, bound, profile });
  });

  // 4. 💰 Friends Savings (club-wide aggregate totals only — no individual data)
  bot.hears(['💰 Friends Savings', 'Friends Savings', '💰 friend Savings', 'friend Savings'], async (ctx) => {
    const { profile, bound, keyboard } = await resolveBoundForCtx(ctx);
    await memberFeatures.handleFriendsSavings(ctx, { db, bound, profile, keyboard });
  });

  // Shared Materials Space (PDF, Word & All Shared Files/Media inside Bot)
  const sharedMaterialsStates = new Map(); // tgId -> { filter: 'all'|'pdf'|'word'|'other', page: 1, fromAdminPanel: false }

  const classifyMaterialCategory = (item) => {
    const name = String(item.original_name || item.file_url || '').toLowerCase();
    const mime = String(item.mime_type || '').toLowerCase();
    const mediaType = String(item.media_type || '').toLowerCase();
    const ext = path.extname(name.split('?')[0]);

    if (ext === '.pdf' || mime === 'application/pdf') {
      return { category: 'pdf', icon: '📕', label: 'PDF' };
    }
    if (
      ext === '.doc' ||
      ext === '.docx' ||
      mime === 'application/msword' ||
      mime === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
    ) {
      return { category: 'word', icon: '📘', label: ext === '.doc' ? 'Word (.doc)' : 'Word (.docx)' };
    }
    if (mediaType === 'image' || ['.jpg', '.jpeg', '.png', '.gif', '.webp'].includes(ext) || mime.startsWith('image/')) {
      return { category: 'other', icon: '🖼️', label: 'Image', isImage: true };
    }
    if (mediaType === 'video' || ['.mp4', '.mov', '.webm'].includes(ext) || mime.startsWith('video/')) {
      return { category: 'other', icon: '🎥', label: 'Video' };
    }
    if (mediaType === 'audio' || ['.mp3', '.wav', '.ogg', '.m4a'].includes(ext) || mime.startsWith('audio/')) {
      return { category: 'other', icon: '🎵', label: 'Audio' };
    }
    if (['.xls', '.xlsx', '.csv'].includes(ext)) {
      return { category: 'other', icon: '📊', label: 'Spreadsheet' };
    }
    return { category: 'other', icon: '📎', label: 'File' };
  };

  const fetchSharedMaterials = async (filterType = 'all') => {
    const [smRows, msgRows] = await Promise.all([
      db.prepare(
        `SELECT id, sender_id, sender_name, file_name, original_name, file_url, mime_type, media_type, caption, size_bytes, scope, created_at
         FROM shared_materials
         ORDER BY created_at DESC, id DESC
         LIMIT 200`
      ).all().catch(() => []),
      db.prepare(
        `SELECT m.id, m.sender_id, m.content, m.media_url, m.media_type, m.created_at,
                u.full_name, u.nickname, u.email
         FROM messages m
         LEFT JOIN users u ON (
           m.sender_id = u.id
           OR (m.sender_id = 4 AND (u.id = 1 OR u.email = 'ermiasgesgis@gmail.com'))
           OR (m.sender_id = 5 AND (u.id = 12 OR u.email = 'teshomeneri8@gmail.com'))
           OR (m.sender_id = 6 AND (u.id = 10 OR u.email = 'dirshageb@gmail.com'))
         )
         WHERE m.media_url IS NOT NULL AND TRIM(m.media_url) != '' AND m.receiver_id IS NULL
         ORDER BY m.created_at DESC, m.id DESC
         LIMIT 200`
      ).all().catch(() => [])
    ]);

    const byUrl = new Map();
    const combined = [];

    for (const r of (Array.isArray(smRows) ? smRows : [])) {
      if (!r?.file_url) continue;
      const urlKey = String(r.file_url).split('?')[0];
      if (byUrl.has(urlKey)) continue;
      const orig = r.original_name || botNotifier.extractCleanFilename(r.file_url, 'document');
      const item = {
        sourceType: 'sm',
        sourceId: r.id,
        callbackKey: `mat_get_sm_${r.id}`,
        original_name: orig,
        file_url: r.file_url,
        mime_type: r.mime_type || '',
        media_type: r.media_type || 'file',
        sender_name: r.sender_name || 'Member',
        caption: r.caption || '',
        size_bytes: Number(r.size_bytes || 0),
        created_at: r.created_at
      };
      item.meta = classifyMaterialCategory(item);
      byUrl.set(urlKey, item);
      combined.push(item);
    }

    for (const m of (Array.isArray(msgRows) ? msgRows : [])) {
      if (!m?.media_url) continue;
      const urlKey = String(m.media_url).split('?')[0];
      if (byUrl.has(urlKey)) continue;
      const orig = botNotifier.extractCleanFilename(m.media_url, 'attachment');
      const senderName =
        m.full_name ||
        m.nickname ||
        (m.email ? m.email.split('@')[0] : null) ||
        'Member';
      const item = {
        sourceType: 'msg',
        sourceId: m.id,
        callbackKey: `mat_get_msg_${m.id}`,
        original_name: orig,
        file_url: m.media_url,
        mime_type: '',
        media_type: m.media_type || 'file',
        sender_name: senderName,
        caption: m.content || '',
        size_bytes: 0,
        created_at: m.created_at
      };
      item.meta = classifyMaterialCategory(item);
      byUrl.set(urlKey, item);
      combined.push(item);
    }

    combined.sort((a, b) => new Date(b.created_at || 0) - new Date(a.created_at || 0));

    const counts = {
      all: combined.length,
      pdf: combined.filter((i) => i.meta.category === 'pdf').length,
      word: combined.filter((i) => i.meta.category === 'word').length,
      other: combined.filter((i) => i.meta.category === 'other').length
    };

    const filtered = filterType === 'all'
      ? combined
      : combined.filter((i) => i.meta.category === filterType);

    return { items: filtered, counts };
  };

  const renderSharedMaterialsView = async (ctx, { filter = null, page = null, fromAdminPanel = null, isEdit = false } = {}) => {
    const profile = await getTelegramProfile(ctx);
    if (!profile?.canView) {
      if (ctx.callbackQuery) ackCb(ctx, '🔒 Please bind your account first', { show_alert: true });
      return memberFeatures.promptBindFirst(ctx);
    }

    const tgId = ctx.from.id.toString();
    const prev = sharedMaterialsStates.get(tgId) || { filter: 'all', page: 1, fromAdminPanel: false };
    const state = {
      filter: filter || prev.filter || 'all',
      page: page || prev.page || 1,
      fromAdminPanel: fromAdminPanel !== null ? fromAdminPanel : Boolean(prev.fromAdminPanel)
    };
    sharedMaterialsStates.set(tgId, state);

    const { items, counts } = await fetchSharedMaterials(state.filter);
    const pageSize = 5;
    const totalPages = Math.max(1, Math.ceil(items.length / pageSize));
    const currentPage = Math.min(Math.max(1, state.page), totalPages);
    state.page = currentPage;

    const slice = items.slice((currentPage - 1) * pageSize, currentPage * pageSize);
    const filterTitleMap = {
      all: `All Materials (${counts.all})`,
      pdf: `PDF Documents (${counts.pdf})`,
      word: `Word Documents (${counts.word})`,
      other: `Other Files & Media (${counts.other})`
    };

    let text =
      `📁 <b>SHARED MATERIALS SPACE</b>\n` +
      `📚 <b>View:</b> ${filterTitleMap[state.filter] || filterTitleMap.all}\n` +
      `📄 <b>Page:</b> ${currentPage} of ${totalPages}\n\n`;

    if (slice.length === 0) {
      text +=
        `<i>No shared materials found in this category yet.</i>\n\n` +
        (profile.canPost
          ? `💡 Send a <b>PDF (.pdf)</b> or <b>Word (.doc, .docx)</b> file anytime in this chat to share it with the club.`
          : `💡 Files shared by admins via Friends Chat or this bot will appear here automatically.`);
    } else {
      text += slice.map((item, idx) => {
        const num = (currentPage - 1) * pageSize + idx + 1;
        const sizeNote = item.size_bytes > 0 ? ` (${formatFileSize(item.size_bytes)})` : '';
        const dateLabel = item.created_at
          ? new Date(item.created_at).toLocaleDateString('en-US', {
              timeZone: 'Africa/Addis_Ababa',
              month: 'short',
              day: 'numeric',
              year: 'numeric'
            })
          : 'Recent';
        const noteLine = item.caption ? `\n   📝 <i>"${escapeHtml(String(item.caption).slice(0, 70))}"</i>` : '';
        return (
          `${num}. ${item.meta.icon} <b>${escapeHtml(item.original_name)}</b>${sizeNote}\n` +
          `   👤 ${escapeHtml(item.sender_name)} · 📅 ${dateLabel}${noteLine}`
        );
      }).join('\n\n');
      text += `\n\n<i>Tap any button below to receive the file right here in Telegram:</i>`;
    }

    const filterSuffix = state.fromAdminPanel ? 'adm' : 'home';
    const buttons = [
      [
        Markup.button.callback(`${state.filter === 'all' ? '✓ ' : ''}All (${counts.all})`, `mat_menu_all_${filterSuffix}`),
        Markup.button.callback(`${state.filter === 'pdf' ? '✓ ' : ''}📕 PDF (${counts.pdf})`, `mat_menu_pdf_${filterSuffix}`),
        Markup.button.callback(`${state.filter === 'word' ? '✓ ' : ''}📘 Word (${counts.word})`, `mat_menu_word_${filterSuffix}`),
        Markup.button.callback(`${state.filter === 'other' ? '✓ ' : ''}🖼️ Media (${counts.other})`, `mat_menu_other_${filterSuffix}`)
      ]
    ];

    for (let i = 0; i < slice.length; i++) {
      const item = slice[i];
      const num = (currentPage - 1) * pageSize + i + 1;
      const shortName = item.original_name.length > 26 ? `${item.original_name.slice(0, 23)}...` : item.original_name;
      buttons.push([
        Markup.button.callback(`📥 ${num}. ${shortName}`, item.callbackKey)
      ]);
    }

    if (totalPages > 1) {
      const navRow = [];
      if (currentPage > 1) navRow.push(Markup.button.callback('◀️ Previous', `mat_page_${currentPage - 1}`));
      if (currentPage < totalPages) navRow.push(Markup.button.callback('Next ▶️', `mat_page_${currentPage + 1}`));
      if (navRow.length > 0) buttons.push(navRow);
    }

    if (profile.canPost) {
      buttons.push([Markup.button.callback('📤 Share New PDF / Word', 'menu_post_document')]);
    }

    buttons.push([
      Markup.button.callback('🔄 Refresh', 'mat_refresh'),
      Markup.button.callback('🔙 Go Back', state.fromAdminPanel ? 'admin_panel_home' : 'rpt_back_home')
    ]);

    const markup = Markup.inlineKeyboard(buttons);
    if (isEdit && ctx.callbackQuery) {
      return respondWithCard(ctx, text, markup);
    }
    return ctx.reply(text, { parse_mode: 'HTML', ...markup });
  };

  bot.hears(['📁 Materials', 'Materials', '📁 Shared Materials', 'Shared Materials', '📚 Shared Materials'], async (ctx) => {
    return renderSharedMaterialsView(ctx, { filter: 'all', page: 1, fromAdminPanel: false, isEdit: false });
  });

  bot.action('mat_menu_home_adm', async (ctx) => {
    ackCb(ctx);
    return renderSharedMaterialsView(ctx, { filter: 'all', page: 1, fromAdminPanel: true, isEdit: true });
  });

  bot.action(/^mat_menu_(all|pdf|word|other)_(adm|home)$/, async (ctx) => {
    const [, fType, origin] = ctx.match;
    ackCb(ctx);
    return renderSharedMaterialsView(ctx, {
      filter: fType,
      page: 1,
      fromAdminPanel: origin === 'adm',
      isEdit: true
    });
  });

  bot.action(/^mat_page_(\d+)$/, async (ctx) => {
    const pageNum = Number(ctx.match[1] || 1);
    ackCb(ctx);
    return renderSharedMaterialsView(ctx, { page: pageNum, isEdit: true });
  });

  bot.action('mat_refresh', async (ctx) => {
    ackCb(ctx, 'Refreshing...');
    return renderSharedMaterialsView(ctx, { isEdit: true });
  });

  bot.action(/^mat_get_(sm|msg)_(\d+)$/, async (ctx) => {
    const [, srcType, srcId] = ctx.match;
    const profile = await getTelegramProfile(ctx);
    if (!profile?.canView) {
      return ackCb(ctx, '🔒 Please bind your account first', { show_alert: true });
    }
    ackCb(ctx, 'Preparing document...');

    try {
      let item = null;
      if (srcType === 'sm') {
        const row = await db.prepare('SELECT * FROM shared_materials WHERE id = ?').get(srcId).catch(() => null);
        if (row) {
          item = {
            original_name: row.original_name || botNotifier.extractCleanFilename(row.file_url, 'document'),
            file_url: row.file_url,
            mime_type: row.mime_type || '',
            media_type: row.media_type || 'file',
            sender_name: row.sender_name || 'Member',
            caption: row.caption || '',
            created_at: row.created_at
          };
        }
      } else {
        const msg = await db.prepare(
          `SELECT m.*, u.full_name, u.nickname, u.email
           FROM messages m
           LEFT JOIN users u ON (
             m.sender_id = u.id
             OR (m.sender_id = 4 AND (u.id = 1 OR u.email = 'ermiasgesgis@gmail.com'))
             OR (m.sender_id = 5 AND (u.id = 12 OR u.email = 'teshomeneri8@gmail.com'))
             OR (m.sender_id = 6 AND (u.id = 10 OR u.email = 'dirshageb@gmail.com'))
           )
           WHERE m.id = ? AND m.media_url IS NOT NULL`
        ).get(srcId).catch(() => null);

        const requesterUserId = profile.user?.id ? Number(profile.user.id) : null;
        if (msg && (msg.receiver_id === null || (requesterUserId && (Number(msg.sender_id) === requesterUserId || Number(msg.receiver_id) === requesterUserId)))) {
          item = {
            original_name: botNotifier.extractCleanFilename(msg.media_url, 'attachment'),
            file_url: msg.media_url,
            mime_type: '',
            media_type: msg.media_type || 'file',
            sender_name: msg.full_name || msg.nickname || (msg.email ? msg.email.split('@')[0] : 'Member'),
            caption: msg.content || '',
            created_at: msg.created_at
          };
        }
      }

      if (!item || !item.file_url) {
        return ctx.reply('⚠️ Sorry, that shared material could not be found.');
      }

      const meta = classifyMaterialCategory(item);
      const resolved = await botNotifier.resolveTelegramFileSource({
        db,
        mediaUrl: item.file_url,
        uploadsDir: UPLOADS_DIR,
        fallbackFilename: item.original_name
      });

      const dateLabel = item.created_at
        ? new Date(item.created_at).toLocaleDateString('en-US', {
            timeZone: 'Africa/Addis_Ababa',
            month: 'short',
            day: 'numeric',
            year: 'numeric'
          })
        : 'Recent';

      const docCaption =
        `${meta.icon} <b>${escapeHtml(item.original_name)}</b>\n` +
        `👤 <b>Shared by:</b> ${escapeHtml(item.sender_name)} · 📅 ${dateLabel}` +
        (item.caption ? `\n📝 <b>Note:</b> "${escapeHtml(item.caption)}"` : '');

      const tgFile = resolved?.source
        ? { source: Buffer.from(resolved.source), filename: item.original_name }
        : { url: resolved.url, filename: item.original_name };

      const matState = sharedMaterialsStates.get(ctx.from.id.toString());
      const extraMarkup = Markup.inlineKeyboard([
        [Markup.button.callback('📁 Back to All Materials', matState?.fromAdminPanel ? 'mat_menu_home_adm' : 'mat_menu_all_home')]
      ]);

      if (meta.isImage) {
        await ctx.replyWithPhoto(tgFile, { caption: docCaption, parse_mode: 'HTML', ...extraMarkup }).catch(async () => {
          await ctx.replyWithDocument(tgFile, { caption: docCaption, parse_mode: 'HTML', ...extraMarkup });
        });
      } else {
        await ctx.replyWithDocument(tgFile, { caption: docCaption, parse_mode: 'HTML', ...extraMarkup });
      }
    } catch (err) {
      console.error('Failed to send shared material:', err);
      await ctx.reply('❌ Could not deliver this file right now. Please try again.').catch(() => { });
    }
  });

  // 5. ⚙️ Admin Panel (admin-only inline hub — never exposed on member keyboard)
  const handleAdminPanel = async (ctx) => {
    const profile = await getTelegramProfile(ctx);
    if (!profile?.isAdmin) {
      if (ctx.callbackQuery) {
        return ctx.answerCbQuery('⛔ Access Denied: Admins only.', { show_alert: true });
      }
      return ctx.reply('⛔ Access Denied: Only Admins and Super Admin can open the Admin Panel.', getMainKeyboard(profile));
    }

    const rows = [
      [
        Markup.button.callback('📝 Post', 'admin_panel_post'),
        Markup.button.callback('👥 Messages', 'admin_panel_messages')
      ]
    ];
    if (profile.isSuperAdmin) {
      rows.push([
        Markup.button.callback('📋 Requests', 'req_menu_home'),
        Markup.button.callback('🛡️ Admins', 'admin_mgr_dashboard')
      ]);
    }
    rows.push([
      Markup.button.callback('📁 Shared Materials', 'mat_menu_home_adm'),
      Markup.button.callback('📊 Financial Review', 'admin_panel_finance')
    ]);
    rows.push([
      Markup.button.callback('🧾 Member / Group Reports (Admin)', 'stmt_admin_members')
    ]);
    rows.push([
      Markup.button.callback('🔙 Go Back', 'rpt_back_home')
    ]);

    const roleLabel = profile.isSuperAdmin ? 'SUPER ADMIN' : 'ADMIN';
    const text =
      `⚙️ <b>F.R.I.E.N.D.S ADMIN PANEL</b> (<i>${roleLabel}</i>)\n\n` +
      `Select an administrative action below:`;

    return respondWithCard(ctx, text, Markup.inlineKeyboard(rows));
  };

  bot.hears(['⚙️ Admin Panel', 'Admin Panel'], handleAdminPanel);
  bot.action('admin_panel_home', async (ctx) => {
    ackCb(ctx);
    return handleAdminPanel(ctx);
  });

  bot.action('admin_panel_post', async (ctx) => {
    const profile = await getTelegramProfile(ctx);
    if (!profile?.canPost) {
      return ackCb(ctx, '⛔ Access Denied: Admins only.', { show_alert: true });
    }
    ackCb(ctx);
    return handlePostMenu(ctx);
  });

  bot.action('admin_panel_messages', async (ctx) => {
    const profile = await getTelegramProfile(ctx);
    if (!profile?.isAdmin) {
      return ackCb(ctx, '⛔ Access Denied: Admins only.', { show_alert: true });
    }
    ackCb(ctx);
    return handleViewMessages(ctx);
  });

  bot.action('admin_panel_finance', async (ctx) => {
    const profile = await getTelegramProfile(ctx);
    if (!profile?.isAdmin) {
      return ackCb(ctx, '⛔ Access Denied: Admins only.', { show_alert: true });
    }
    ackCb(ctx);
    return handleFinancialSummary(ctx);
  });

  // Backwards-compatible text triggers (if user types legacy label manually, route safely without cluttering main keyboard)
  bot.hears(['💰 My Balance', 'My Balance', '📊 My Status', 'My Status'], async (ctx) => {
    const { bound, keyboard } = await resolveBoundForCtx(ctx);
    await memberFeatures.handleMyAccount(ctx, { db, bound, keyboard });
  });

  // Inline callbacks for 📈 My Progress -> PDF delivery
  bot.action(/^prog_(month|year|full|cycle)_([^_]+)(?:_(\d+))?$/, async (ctx) => {
    const [, rangeType, reqMemberId, cycleId] = ctx.match;
    ackCb(ctx, 'Generating PDF...');
    const { profile, bound, keyboard } = await resolveBoundForCtx(ctx);
    await memberFeatures.handleSendStatement(ctx, {
      db,
      bound,
      profile,
      format: 'pdf',
      rangeType,
      cycleId: cycleId ? Number(cycleId) : null,
      requestedMemberId: reqMemberId,
      showSubmenu: false,
      keyboard
    });
  });

  // Inline callbacks for 🧾 Report 2-Step Menu (Format First -> Timeframe -> File + Working Go Back)
  bot.action(/^rpt_fmt_(pdf|csv)_([^_]+)_(.+)$/, async (ctx) => {
    const [, format, targetKey, backTarget] = ctx.match;
    ackCb(ctx);
    const { profile, bound } = await resolveBoundForCtx(ctx);
    await memberFeatures.handleReportTimeframeMenu(ctx, {
      db,
      bound,
      profile,
      format,
      targetKey,
      backTarget,
      isEdit: true
    });
  });

  bot.action(/^rpt_step1_([^_]+)_(.+)$/, async (ctx) => {
    const [, targetKey, backTarget] = ctx.match;
    ackCb(ctx);
    const { profile, bound } = await resolveBoundForCtx(ctx);
    let targetLabel = null;
    if (targetKey === 'group') {
      targetLabel = 'All Friends (Group)';
    } else if (bound?.member && String(targetKey) !== String(bound.member.id) && profile?.isAdmin) {
      try {
        const mRow = await db.prepare('SELECT name FROM savings_members WHERE id = ?').get(targetKey);
        if (mRow?.name) targetLabel = mRow.name;
      } catch (e) { }
    }
    await memberFeatures.handleReportMenu(ctx, {
      db,
      bound,
      profile,
      targetMemberId: targetKey,
      targetLabel,
      backTarget,
      isEdit: true
    });
  });

  bot.action('rpt_back_home', async (ctx) => {
    ackCb(ctx, 'Returned to Main Menu');
    const profile = await getTelegramProfile(ctx);
    try {
      await ctx.editMessageText('🏠 <b>Returned to Main Menu.</b>', { parse_mode: 'HTML' });
    } catch (e) { }
    await ctx.reply(
      '🏠 <b>Main Menu</b>\nTap a menu button below anytime.',
      { parse_mode: 'HTML', ...getMainKeyboard(profile) }
    ).catch(() => { });
  });

  const renderAdminStatementPicker = async (ctx, fmt = null) => {
    const { profile, bound } = await resolveBoundForCtx(ctx);
    if (!profile?.isAdmin) {
      return ackCb(ctx, '⛔ Admins only: you can only download your own statement.', { show_alert: true });
    }
    ackCb(ctx);
    const members = await weeklyTracker.getActiveSavingsMembers(db);
    const buttons = members.map(m => [
      Markup.button.callback(
        `👤 ${m.name}`,
        fmt ? `rpt_fmt_${fmt}_${m.id}_adm_pick_${fmt}` : `rpt_step1_${m.id}_adm_pick`
      )
    ]);
    buttons.push([
      Markup.button.callback(
        '👥 All Friends (Group)',
        fmt ? `rpt_fmt_${fmt}_group_adm_pick_${fmt}` : 'rpt_step1_group_adm_pick'
      )
    ]);
    const selfKey = bound?.member ? String(bound.member.id) : 'group';
    buttons.push([
      Markup.button.callback(
        '🔙 Go Back',
        fmt ? `rpt_fmt_${fmt}_${selfKey}_home` : 'admin_panel_home'
      )
    ]);

    return respondWithCard(
      ctx,
      `👥 <b>Admin Statement Picker</b>\nSelect any single member or full group statement:`,
      Markup.inlineKeyboard(buttons)
    );
  };

  bot.action(/^rpt_back_adm_pick(?:_(pdf|csv))?$/, async (ctx) => {
    const fmt = ctx.match[1] || null;
    return renderAdminStatementPicker(ctx, fmt);
  });

  // Inline callbacks for 🧾 Report (PDF Statement / CSV Export / Archived / Admin Scope)
  bot.action(/^stmt_(pdf|csv)_(month|year|full|cycle)_([^_]+)(?:_(\d+))?$/, async (ctx) => {
    const [, format, rangeType, reqMemberId, cycleId] = ctx.match;
    ackCb(ctx, `Generating ${format.toUpperCase()}...`);
    const { profile, bound, keyboard } = await resolveBoundForCtx(ctx);
    await memberFeatures.handleSendStatement(ctx, {
      db,
      bound,
      profile,
      format,
      rangeType,
      cycleId: cycleId ? Number(cycleId) : null,
      requestedMemberId: reqMemberId,
      showSubmenu: false,
      keyboard
    });
  });

  bot.action(/^stmt_admin_members(?:_(pdf|csv))?$/, async (ctx) => {
    const fmt = ctx.match[1] || null;
    return renderAdminStatementPicker(ctx, fmt);
  });

  // Menu command: /menu or /keyboard
  bot.command(['menu', 'keyboard'], async (ctx) => {
    const profile = await getTelegramProfile(ctx);
    ctx.reply('🔘 <b>Menu refreshed.</b>\nTap <b>⊞</b> in your message bar anytime to minimize or show the buttons.', {
      parse_mode: 'HTML',
      ...getMainKeyboard(profile)
    });
  });

  // Help command & button handler
  const handleHelp = async (ctx) => {
    const profile = await getTelegramProfile(ctx);
    return memberFeatures.handleMemberHelp(ctx, {
      isAdmin: Boolean(profile?.isAdmin),
      keyboard: getMainKeyboard(profile)
    });
  };

  bot.help(handleHelp);
  bot.command('help', handleHelp);
  bot.hears(['ℹ️ Help', 'Help', 'help', '/help', '❓ Help'], handleHelp);

  // Quick Action Handler for text messages
  bot.on('text', async (ctx) => {
    const text = ctx.message.text.trim();
    if (text.startsWith('/')) return; // Handled by command dispatchers

    // Step 0: Check if message is a One-Time Profile Bind Code (works even before approval!)
    const bindAttempt = await memberFeatures.tryRedeemBindCode({ db, ctx, text, logAction });
    if (bindAttempt.handled) {
      if (bindAttempt.bound && ctx.from?.id) invalidateTgCache(ctx.from.id);
      return;
    }

    const profile = await getTelegramProfile(ctx);
    const tgId = ctx.from.id.toString();

    // Block unapproved / pending users from any other interaction -> prompt to bind first
    if (!profile.canView) {
      if (profile.isPending) {
        return memberFeatures.promptBindFirst(ctx);
      }
      return memberFeatures.promptBindFirst(ctx);
    }

    // Check conversation state
    const state = userStates.get(tgId);

    if (state?.action === 'awaiting_reply_msg') {
      userStates.delete(tgId);
      await publishChatMessage(profile, ctx, text, state.replyToId);

      return ctx.reply(
        `✅ <b>Reply sent to ${escapeHtml(state.targetName || 'Message')}!</b>\n\n"${escapeHtml(text)}"`,
        {
          parse_mode: 'HTML',
          ...getMainKeyboard(profile)
        }
      );
    }

    if (state?.action === 'awaiting_chat_post') {
      if (!profile.canPost) {
        userStates.delete(tgId);
        return ctx.reply('⛔ Only Admins can post to live chat.', getMemberKeyboard());
      }

      await publishChatMessage(profile, ctx, text);
      userStates.delete(tgId);

      return ctx.reply(
        `✅ <b>Message Posted to Live Chat!</b>\n\n"${escapeHtml(text)}"`,
        {
          parse_mode: 'HTML',
          ...getAdminKeyboard(profile.isSuperAdmin)
        }
      );
    }

    if (state?.action === 'awaiting_announcement') {
      if (!profile.canPost) {
        userStates.delete(tgId);
        return ctx.reply('⛔ Only Admins can broadcast announcements.', getMemberKeyboard());
      }

      await publishAnnouncementMessage(profile, ctx, text);
      userStates.delete(tgId);

    const hasAnonAnnounce = profile.isSuperAdmin;
    return ctx.reply(
      `✅ <b>Official Announcement Broadcasted${hasAnonAnnounce ? ' as System' : ''}!</b>\n\n` +
      (hasAnonAnnounce ? `📢 <b>Official Announcement</b>\n\n${escapeHtml(text)}` : `"${escapeHtml(text)}"`),
      {
        parse_mode: 'HTML',
        ...getAdminKeyboard(profile.isSuperAdmin)
      }
    );
    }

    if (state?.action === 'awaiting_msg_search') {
      userStates.delete(tgId);
      const query = text.trim();
      const viewerState = msgViewerStates.get(tgId) || { page: 1, startDate: null, endDate: null, dateLabel: null, query: null };
      viewerState.query = query;
      viewerState.page = 1;
      msgViewerStates.set(tgId, viewerState);

      await ctx.reply(`🔍 <i>Search query set to:</i> <b>${escapeHtml(query)}</b>`, {
        parse_mode: 'HTML',
        ...getMainKeyboard(profile)
      });
      return renderMessageView(ctx, tgId, false);
    }

    if (state?.action === 'awaiting_msg_date_filter') {
      const trimmed = text.trim();
      const rangeMatch = trimmed.match(/^(\d{4}-\d{2}-\d{2})\s*(?:to|-)\s*(\d{4}-\d{2}-\d{2})$/i);
      const singleMatch = trimmed.match(/^(\d{4}-\d{2}-\d{2})$/);
      let startDate = null;
      let endDate = null;
      let dateLabel = null;

      if (rangeMatch) {
        startDate = rangeMatch[1];
        endDate = rangeMatch[2];
        if (startDate > endDate) {
          const tmp = startDate;
          startDate = endDate;
          endDate = tmp;
        }
        dateLabel = `${startDate} to ${endDate}`;
      } else if (singleMatch) {
        startDate = singleMatch[1];
        endDate = singleMatch[1];
        dateLabel = startDate;
      } else {
        return ctx.reply(
          `⚠️ <b>Invalid Date Format</b>\n\n` +
          `Please provide a valid date format:\n` +
          `• <code>YYYY-MM-DD</code> (e.g. <code>2026-10-15</code>)\n` +
          `• <code>YYYY-MM-DD to YYYY-MM-DD</code> (e.g. <code>2026-10-01 to 2026-10-16</code>)\n\n` +
          `<i>(Send ❌ Cancel or /cancel to abort)</i>`,
          { parse_mode: 'HTML', ...getCancelKeyboard() }
        );
      }

      userStates.delete(tgId);
      const viewerState = msgViewerStates.get(tgId) || { page: 1, startDate: null, endDate: null, dateLabel: null, query: null };
      viewerState.startDate = startDate;
      viewerState.endDate = endDate;
      viewerState.dateLabel = dateLabel;
      viewerState.page = 1;
      msgViewerStates.set(tgId, viewerState);

      await ctx.reply(`📅 <i>Date filter set to:</i> <b>${escapeHtml(dateLabel)}</b>`, {
        parse_mode: 'HTML',
        ...getMainKeyboard(profile)
      });
      return renderMessageView(ctx, tgId, false);
    }

    if (state?.action === 'awaiting_add_admin_target') {
      userStates.delete(tgId);
      const target = text.trim();
      const cleanTarget = target.replace(/^@/, '');

      return ctx.reply(
        `🎯 <b>CONFIGURE ADMIN & ROLE</b>\n\n` +
        `Target: <b>${escapeHtml(target)}</b>\n\n` +
        `Select the required role to assign to this user:`,
        {
          parse_mode: 'HTML',
          ...Markup.inlineKeyboard([
            [
              Markup.button.callback('🛡️ Role: ADMIN (Full Access)', `admin_assign_admin_${cleanTarget}`),
              Markup.button.callback('👤 Role: MEMBER (View Only)', `admin_assign_user_${cleanTarget}`)
            ],
            [
              Markup.button.callback('🚫 Revoke / Reject Access', `admin_assign_rejected_${cleanTarget}`),
              Markup.button.callback('🗑️ Remove from Bot', `admin_assign_remove_${cleanTarget}`)
            ],
            [
              Markup.button.callback('❌ Cancel', 'admin_mgr_cancel')
            ]
          ])
        }
      );
    }

    // If an Admin sends text without pressing a button first, offer quick publishing buttons
    if (profile.canPost) {
      pendingPosts.set(tgId, text);
      return ctx.reply(
        `📝 <b>Publishing Options</b>\n\n"${escapeHtml(text)}"\n\nWhere would you like to post this?`,
        {
          parse_mode: 'HTML',
          ...Markup.inlineKeyboard([
            [
              Markup.button.callback('💬 Post to Chat', 'publish_chat'),
              Markup.button.callback('📢 Announcement', 'publish_announce')
            ],
            [
              Markup.button.callback('❌ Cancel', 'publish_dismiss')
            ]
          ])
        }
      );
    }

    // If a view-only member sends text
    return ctx.reply(
      `ℹ️ You are in View-Only mode.\nOnly Admins and Super Admin can publish posts or announcements.\nUse the keyboard below to navigate:`,
      getMemberKeyboard()
    );
  });

  // Photo Handler (Chat photo / Gallery photo)
  bot.on('photo', async (ctx) => {
    const profile = await getTelegramProfile(ctx);
    const tgId = ctx.from.id.toString();

    if (!profile.canPost) {
      return ctx.reply('⛔ Access Denied: Only Admins and Super Admin can upload photos or media.');
    }

    const state = userStates.get(tgId);
    userStates.delete(tgId);

    try {
      const photos = ctx.message.photo;
      const highestPhoto = photos[photos.length - 1];
      const fileLink = await ctx.telegram.getFileLink(highestPhoto.file_id);

      const res = await fetch(fileLink.href);
      const buffer = Buffer.from(await res.arrayBuffer());
      const fileName = `${Date.now()}-tg-photo.jpg`;
      const localPath = path.join(UPLOADS_DIR, fileName);
      fs.writeFileSync(localPath, buffer);
      await persistTelegramUpload(fileName, buffer, 'image/jpeg');
      const fileUrl = `/uploads/${fileName}`;

      const rawCaption = (ctx.message.caption || '').trim();
      const senderUser = profile.user || {
        id: 4,
        email: profile.isSuperAdmin ? 'ermiasgesgis@gmail.com' : 'admin@friends.local',
        nickname: profile.isSuperAdmin ? 'Super Admin' : (ctx.from.first_name || 'Admin')
      };

      // If in gallery mode or caption has gallery tag
      if (state?.action === 'awaiting_gallery_photo' || rawCaption.toLowerCase().startsWith('/gallery') || rawCaption.toLowerCase().includes('#gallery')) {
        const cleanTitle = rawCaption.replace(/^\/gallery\s*/i, '').replace(/#gallery/gi, '').trim() || 'Community Photo';
        await db.prepare('INSERT INTO gallery (url, title, caption) VALUES (?, ?, ?)').run(
          fileUrl, cleanTitle, `Published by ${senderUser.nickname || senderUser.email} via Telegram Bot`
        );
        logAction(senderUser.id, 'TG_POST_GALLERY', `Posted image to Gallery: ${cleanTitle}`);

        botNotifier.notifyNewMedia({
          bot, db,
          uploader: senderUser,
          title: cleanTitle,
          caption: `Published by ${senderUser.nickname || senderUser.email} via Telegram Bot`,
          mediaUrl: fileUrl,
          mediaType: 'image',
          category: 'Gallery Curator',
          uploadsDir: UPLOADS_DIR
        }).catch(console.error);

        return ctx.reply(
          `🖼️ <b>Photo Published to Website Gallery!</b>\n\nTitle: <b>${escapeHtml(cleanTitle)}</b>`,
          {
            parse_mode: 'HTML',
            ...getAdminKeyboard(profile.isSuperAdmin)
          }
        );
      }

      // Default: post photo to Friends Chat (or reply to target message)
      const cleanCaption = rawCaption.replace(/^\/post\s*/i, '').trim();
      const now = new Date().toISOString();
      const replyToId = state?.action === 'awaiting_reply_msg' ? state.replyToId : null;

      const result = await db.prepare(
        'INSERT INTO messages (sender_id, receiver_id, reply_to_id, content, media_url, media_type, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
      ).run(senderUser.id, null, replyToId || null, cleanCaption, fileUrl, 'image', now);

      const broadcastMsg = {
        id: result.lastInsertRowid,
        sender_id: senderUser.id,
        sender_email: senderUser.email,
        sender_nickname: senderUser.nickname,
        sender_full_name: senderUser.full_name || senderUser.nickname,
        sender_profile_picture: senderUser.profile_picture || null,
        receiver_id: null,
        reply_to_id: replyToId || null,
        content: cleanCaption,
        media_url: fileUrl,
        media_type: 'image',
        created_at: now
      };

      io.to('private').emit('receive_message', broadcastMsg);
      logAction(senderUser.id, 'TG_POST_PHOTO', replyToId ? `Replied with photo to msg #${replyToId}` : `Posted photo to live chat`);

      botNotifier.notifyNewChat({
        bot, db,
        sender: senderUser,
        content: cleanCaption,
        mediaUrl: fileUrl,
        mediaType: 'image',
        receiverId: null,
        replyToId: replyToId || null,
        messageId: result.lastInsertRowid || null,
        uploadsDir: UPLOADS_DIR,
        via: 'Telegram'
      }).catch(console.error);

      ctx.reply(
        replyToId
          ? `📷 <b>Photo reply sent to ${escapeHtml(state?.targetName || 'Message')}!</b>`
          : `📷 <b>Photo posted to Friends Chat!</b>`,
        {
          parse_mode: 'HTML',
          ...getAdminKeyboard(profile.isSuperAdmin)
        }
      );
    } catch (err) {
      console.error('Error handling Telegram photo:', err);
      ctx.reply('⚠️ Error uploading photo: ' + err.message, getAdminKeyboard(profile.isSuperAdmin));
    }
  });

  // Document Handler (PDF, Word .doc/.docx, and supported files sent to bot)
  bot.on('document', async (ctx) => {
    const profile = await getTelegramProfile(ctx);
    const tgId = ctx.from?.id?.toString();
    if (!tgId) return;

    if (!profile || profile.isPending || !profile.canView) {
      return ctx.reply('⛔ Access Denied: You need approved bot access to share documents.');
    }

    if (!profile.canPost) {
      return ctx.reply('⛔ Access Denied: Only Admins and Super Admin can share PDF or Word documents via the bot.');
    }

    const doc = ctx.message?.document;
    if (!doc || !doc.file_id) return;

    const docInfo = classifyDocumentFile(doc);
    if (!docInfo.allowed) {
      return ctx.reply(
        '⚠️ <b>Unsupported Document Type</b>\n\n' +
        'Supported documents: <b>PDF (.pdf)</b> and <b>Word (.doc, .docx)</b> (plus Excel, PowerPoint, and text files).',
        { parse_mode: 'HTML' }
      );
    }

    // Telegram Bot API caps getFile downloads at 20 MB
    if (doc.file_size && doc.file_size > 20 * 1024 * 1024) {
      return ctx.reply(
        '⚠️ <b>File Too Large (20 MB Limit)</b>\n\n' +
        'Telegram bots can download files up to 20 MB. Please send a smaller document or upload directly on the website.',
        { parse_mode: 'HTML', ...getMainKeyboard(profile) }
      );
    }

    const state = userStates.get(tgId);
    userStates.delete(tgId);

    try {
      const fileLink = await ctx.telegram.getFileLink(doc.file_id);
      const res = await fetch(fileLink.href);
      if (!res.ok) {
        throw new Error(`HTTP ${res.status} downloading Telegram document`);
      }

      const buffer = Buffer.from(await res.arrayBuffer());
      const rawOrigName = path.basename(doc.file_name || `document${docInfo.defaultExt}`);
      const safeOriginalName = rawOrigName
        .replace(/[^a-zA-Z0-9._()\s-]/g, '_')
        .replace(/\s+/g, '_')
        .replace(/^_+/, '') || `document${docInfo.defaultExt}`;
      const finalOriginalName = path.extname(safeOriginalName)
        ? safeOriginalName
        : `${safeOriginalName}${docInfo.defaultExt}`;

      const fileName = `${Date.now()}-${finalOriginalName}`;
      await persistTelegramUpload(fileName, buffer, docInfo.mimeType);
      const fileUrl = `/uploads/${fileName}`;
      const caption = ctx.message.caption ? ctx.message.caption.trim() : '';

      const docMeta = {
        fileName,
        originalName: finalOriginalName,
        fileUrl,
        mimeType: docInfo.mimeType,
        docLabel: docInfo.label,
        docIcon: docInfo.icon,
        mediaType: docInfo.mediaType,
        isPdf: Boolean(docInfo.isPdf),
        isWord: Boolean(docInfo.isWord),
        caption,
        sizeBytes: buffer.length,
        createdAt: Date.now()
      };

      // If user explicitly chose "Reply" or "Post to Live Chat", post straight to chat immediately
      if (state?.action === 'awaiting_reply_msg') {
        await publishDocumentToChat(profile, ctx, docMeta, { replyToId: state.replyToId });
        await ctx.reply(
          `✅ <b>Document Reply Sent to ${escapeHtml(state.targetName || 'Message')}!</b>\n\n` +
          `${docMeta.docIcon} <b>File:</b> <code>${escapeHtml(docMeta.originalName)}</code> (${formatFileSize(docMeta.sizeBytes)})` +
          (caption ? `\n📝 <b>Note:</b> "${escapeHtml(caption)}"` : ''),
          {
            parse_mode: 'HTML',
            ...getMainKeyboard(profile)
          }
        );
        return;
      }

      if (state?.action === 'awaiting_chat_post') {
        await publishDocumentToChat(profile, ctx, docMeta);
        docMeta.alreadyNotifiedAdmins = true;
        pendingDocuments.set(tgId, docMeta);
        await ctx.reply(
          `✅ <b>${escapeHtml(docMeta.docLabel)} Posted to Friends Chat!</b>\n\n` +
          `${docMeta.docIcon} <b>File:</b> <code>${escapeHtml(docMeta.originalName)}</code> (${formatFileSize(docMeta.sizeBytes)})\n` +
          (caption ? `📝 <b>Note:</b> "${escapeHtml(caption)}"\n` : '') +
          `\nWant to also push the file to all approved Telegram bot members?`,
          {
            parse_mode: 'HTML',
            ...Markup.inlineKeyboard([
              [Markup.button.callback('👥 Also Send to All Bot Members', 'doc_share_members')],
              [Markup.button.callback('✅ Done', 'doc_share_done')]
            ])
          }
        );
        await ctx.reply('🏠 Main Menu restored.', getMainKeyboard(profile)).catch(() => { });
        return;
      }

      // Default or awaiting_document_share: let admin pick target destination in 1 tap
      pendingDocuments.set(tgId, docMeta);
      const sizeStr = formatFileSize(docMeta.sizeBytes);
      await ctx.reply(
        `📄 <b>DOCUMENT READY TO SHARE</b>\n\n` +
        `${docMeta.docIcon} <b>File:</b> <code>${escapeHtml(docMeta.originalName)}</code>\n` +
        `📦 <b>Format:</b> ${escapeHtml(docMeta.docLabel)} · ${sizeStr}\n` +
        (caption ? `📝 <b>Note:</b> "${escapeHtml(caption)}"\n` : '') +
        `\nChoose where to share this document:`,
        {
          parse_mode: 'HTML',
          ...Markup.inlineKeyboard([
            [
              Markup.button.callback('💬 Friends Chat', 'doc_share_chat'),
              Markup.button.callback('👥 Bot Members', 'doc_share_members')
            ],
            [Markup.button.callback('🚀 Share Both (Chat + Bot Members)', 'doc_share_both')],
            [Markup.button.callback('❌ Cancel', 'doc_share_cancel')]
          ])
        }
      );
    } catch (err) {
      console.error('Telegram document upload error:', err);
      await ctx.reply('❌ Failed to process your document. Please try again.', getMainKeyboard(profile)).catch(() => { });
    }
  });

  // Inline action: doc_share_chat
  bot.action('doc_share_chat', async (ctx) => {
    const tgId = ctx.from?.id?.toString();
    const profile = await getTelegramProfile(ctx);
    if (!profile?.canPost) {
      return ctx.answerCbQuery('⛔ Only Admins can share documents.', { show_alert: true });
    }

    const docMeta = pendingDocuments.get(tgId);
    if (!docMeta) {
      await ctx.answerCbQuery('Document expired', { show_alert: true });
      return ctx.editMessageText('⚠️ Document upload expired. Please send the file again.');
    }

    await ctx.answerCbQuery('Posting to Friends Chat...');
    await publishDocumentToChat(profile, ctx, docMeta);
    pendingDocuments.delete(tgId);

    const fullUrl = `${WEBSITE_URL.replace(/\/$/, '')}${docMeta.fileUrl}`;
    await ctx.editMessageText(
      `✅ <b>Shared to Website Friends Chat!</b>\n\n` +
      `${docMeta.docIcon} <b>File:</b> <code>${escapeHtml(docMeta.originalName)}</code> (${formatFileSize(docMeta.sizeBytes)})\n` +
      (docMeta.caption ? `📝 <b>Note:</b> "${escapeHtml(docMeta.caption)}"\n` : '') +
      `🔗 <a href="${escapeHtml(fullUrl)}">Direct Download Link</a>`,
      { parse_mode: 'HTML' }
    ).catch(() => { });
    await ctx.reply('🏠 Main Menu restored.', getMainKeyboard(profile)).catch(() => { });
  });

  // Inline action: doc_share_members
  bot.action('doc_share_members', async (ctx) => {
    const tgId = ctx.from?.id?.toString();
    const profile = await getTelegramProfile(ctx);
    if (!profile?.canPost) {
      return ctx.answerCbQuery('⛔ Only Admins can share documents.', { show_alert: true });
    }

    const docMeta = pendingDocuments.get(tgId);
    if (!docMeta) {
      await ctx.answerCbQuery('Document expired', { show_alert: true });
      return ctx.editMessageText('⚠️ Document upload expired. Please send the file again.');
    }

    await ctx.answerCbQuery('Sending to bot members...');
    const res = await shareDocumentViaTelegram(profile, ctx, docMeta, { scope: 'bot' });
    pendingDocuments.delete(tgId);

    const statusLine = res.allAdminsAlreadyNotified
      ? '👥 <i>Already delivered to all bound admins via Friends Chat alert!</i>'
      : res.noRecipients
        ? '⚠️ <i>No approved bot members/admins currently linked on Telegram.</i>'
        : `👥 <b>Delivered to:</b> ${res.deliveredCount} member(s)${res.failedCount > 0 ? ` (${res.failedCount} failed)` : ''}`;

    await ctx.editMessageText(
      `✅ <b>Document Shared via Telegram Bot!</b>\n\n` +
      `${docMeta.docIcon} <b>File:</b> <code>${escapeHtml(docMeta.originalName)}</code> (${formatFileSize(docMeta.sizeBytes)})\n` +
      (docMeta.caption ? `📝 <b>Note:</b> "${escapeHtml(docMeta.caption)}"\n` : '') +
      statusLine,
      { parse_mode: 'HTML' }
    ).catch(() => { });
    await ctx.reply('🏠 Main Menu restored.', getMainKeyboard(profile)).catch(() => { });
  });

  // Inline action: doc_share_both
  bot.action('doc_share_both', async (ctx) => {
    const tgId = ctx.from?.id?.toString();
    const profile = await getTelegramProfile(ctx);
    if (!profile?.canPost) {
      return ctx.answerCbQuery('⛔ Only Admins can share documents.', { show_alert: true });
    }

    const docMeta = pendingDocuments.get(tgId);
    if (!docMeta) {
      await ctx.answerCbQuery('Document expired', { show_alert: true });
      return ctx.editMessageText('⚠️ Document upload expired. Please send the file again.');
    }

    await ctx.answerCbQuery('Sharing everywhere...');
    docMeta.scope = 'both';
    await publishDocumentToChat(profile, ctx, docMeta, { suppressBotNotify: true, scope: 'both' });
    const res = await shareDocumentViaTelegram(profile, ctx, docMeta, { scope: 'both' });
    pendingDocuments.delete(tgId);

    const fullUrl = `${WEBSITE_URL.replace(/\/$/, '')}${docMeta.fileUrl}`;
    const memberLine = res.noRecipients
      ? '👥 <b>Telegram Members:</b> No approved bound members yet'
      : `👥 <b>Telegram Members:</b> Sent to ${res.deliveredCount} member(s)${res.failedCount > 0 ? ` (${res.failedCount} failed)` : ''}`;

    await ctx.editMessageText(
      `🚀 <b>Shared to Chat &amp; Telegram Members!</b>\n\n` +
      `${docMeta.docIcon} <b>File:</b> <code>${escapeHtml(docMeta.originalName)}</code> (${formatFileSize(docMeta.sizeBytes)})\n` +
      (docMeta.caption ? `📝 <b>Note:</b> "${escapeHtml(docMeta.caption)}"\n` : '') +
      `💬 <b>Website Chat:</b> Posted live (<a href="${escapeHtml(fullUrl)}">Download Link</a>)\n` +
      memberLine,
      { parse_mode: 'HTML' }
    ).catch(() => { });
    await ctx.reply('🏠 Main Menu restored.', getMainKeyboard(profile)).catch(() => { });
  });

  // Inline action: doc_share_done / doc_share_cancel
  bot.action('doc_share_done', async (ctx) => {
    const tgId = ctx.from?.id?.toString();
    const docMeta = pendingDocuments.get(tgId);
    pendingDocuments.delete(tgId);
    await ctx.answerCbQuery('Done');
    await ctx.editMessageText(
      `✅ <b>Document Posted to Friends Chat!</b>` +
      (docMeta ? `\n\n${docMeta.docIcon} <code>${escapeHtml(docMeta.originalName)}</code>` : ''),
      { parse_mode: 'HTML' }
    ).catch(() => { });
  });

  bot.action('doc_share_cancel', async (ctx) => {
    const tgId = ctx.from?.id?.toString();
    const profile = await getTelegramProfile(ctx);
    pendingDocuments.delete(tgId);
    await ctx.answerCbQuery('Cancelled');
    await ctx.editMessageText('❌ Document sharing cancelled.').catch(() => { });
    await ctx.reply('🏠 Main Menu restored.', getMainKeyboard(profile)).catch(() => { });
  });

  // Inline action: reply_msg_<id> (Reply to a specific chat message from Telegram notification)
  bot.action(/^reply_msg_(\d+)$/, async (ctx) => {
    const targetMsgId = Number(ctx.match[1]);
    const tgId = ctx.from?.id?.toString();
    const profile = await getTelegramProfile(ctx);
    if (!profile?.canView) {
      return ackCb(ctx, '🔒 Please bind your account first.', { show_alert: true });
    }
    ackCb(ctx);

    let targetName = 'Message';
    let previewText = '';
    try {
      const targetMsg = await db.prepare(
        `SELECT m.sender_id, m.content, m.media_type, u.nickname, u.full_name, u.email
         FROM messages m
         LEFT JOIN users u ON (
           m.sender_id = u.id
           OR (m.sender_id = 4 AND (u.id = 1 OR u.email = 'ermiasgesgis@gmail.com'))
           OR (m.sender_id = 5 AND (u.id = 12 OR u.email = 'teshomeneri8@gmail.com'))
           OR (m.sender_id = 6 AND (u.id = 10 OR u.email = 'dirshageb@gmail.com'))
         )
         WHERE m.id = ?`
      ).get(targetMsgId);

      if (targetMsg) {
        if (Number(targetMsg.sender_id) === 0 || targetMsg.media_type === 'announcement') {
          targetName = 'System';
        } else if (targetMsg.nickname && String(targetMsg.nickname).trim()) {
          targetName = String(targetMsg.nickname).trim();
        } else if (targetMsg.full_name && String(targetMsg.full_name).trim()) {
          targetName = String(targetMsg.full_name).trim().split(/\s+/)[0];
        } else if (targetMsg.email) {
          targetName = String(targetMsg.email).split('@')[0];
        }
        if (targetMsg.content && String(targetMsg.content).trim()) {
          const raw = String(targetMsg.content).trim();
          previewText = raw.length > 90 ? `${raw.slice(0, 87)}...` : raw;
        } else if (targetMsg.media_type && targetMsg.media_type !== 'text') {
          previewText = `[${targetMsg.media_type} attachment]`;
        }
      }
    } catch (e) { }

    userStates.set(tgId, {
      action: 'awaiting_reply_msg',
      replyToId: targetMsgId,
      targetName
    });

    await ctx.reply(
      `↩️ <b>Replying to ${escapeHtml(targetName)}'s msg</b>\n` +
      (previewText ? `💭 <i>"${escapeHtml(previewText)}"</i>\n\n` : '\n') +
      `Send your reply now (text, photo, or PDF/Word document):\n\n` +
      `<i>(Tap ❌ Cancel below if you change your mind)</i>`,
      { parse_mode: 'HTML', ...getCancelKeyboard() }
    );
  });

  // Inline action: publish_chat
  bot.action('publish_chat', async (ctx) => {
    const tgId = ctx.from?.id?.toString();
    const profile = await getTelegramProfile(ctx);
    if (!profile.canPost) {
      return ctx.answerCbQuery('⛔ Only Admins can publish.', { show_alert: true });
    }

    const text = pendingPosts.get(tgId);
    if (!text) {
      return ctx.editMessageText('⚠️ Post expired or no longer available.');
    }

    await publishChatMessage(profile, ctx, text);
    pendingPosts.delete(tgId);

    ctx.editMessageText(`✅ Posted to Friends Chat!\n\n"${text}"`);
    ctx.answerCbQuery('Posted to chat!');
  });

  // Inline action: publish_announce
  bot.action('publish_announce', async (ctx) => {
    const tgId = ctx.from?.id?.toString();
    const profile = await getTelegramProfile(ctx);
    if (!profile.canPost) {
      return ctx.answerCbQuery('⛔ Only Admins can publish.', { show_alert: true });
    }

    const text = pendingPosts.get(tgId);
    if (!text) {
      return ctx.editMessageText('⚠️ Post expired or no longer available.');
    }

    await publishAnnouncementMessage(profile, ctx, text);
    pendingPosts.delete(tgId);

    ctx.editMessageText(`📢 Official announcement broadcasted to website!\n\n"${text}"`);
    ctx.answerCbQuery('Announcement sent!');
  });

  // Inline action: publish_dismiss
  bot.action('publish_dismiss', async (ctx) => {
    const tgId = ctx.from?.id?.toString();
    const profile = await getTelegramProfile(ctx);
    pendingPosts.delete(tgId);
    ctx.editMessageText('❌ Post cancelled.');
    ctx.answerCbQuery('Cancelled');
    await ctx.reply('🏠 Main Menu restored.', getMainKeyboard(profile)).catch(() => { });
  });

  // Inline action: view_sched (Payment Schedule preview)
  bot.action(/^view_sched_(.+)$/, async (ctx) => {
    const schedKey = ctx.match[1];
    const sched = botNotifier.getPaymentSchedule(schedKey);
    if (!sched) {
      return ctx.answerCbQuery('⚠️ Payment schedule details expired.', { show_alert: true });
    }

    const scheduleText =
      `📅 <b>PAYMENT SCHEDULE</b>\n\n` +
      `👤 <b>Member:</b> <b>${escapeHtml(sched.memberName)}</b>\n` +
      `💵 <b>Payment:</b> <b>ETB ${sched.amount}</b>\n\n` +
      `<b>Consecutive Saturdays (${sched.n} Weeks):</b>\n` +
      sched.saturdays.join('\n');

    try {
      await ctx.editMessageText(scheduleText, {
        parse_mode: 'HTML',
        ...Markup.inlineKeyboard([
          [Markup.button.callback('⬅️ Back to Payment Summary', `back_pay_${schedKey}`)]
        ])
      });
      await ctx.answerCbQuery();
    } catch (err) {
      ctx.reply(scheduleText, { parse_mode: 'HTML' }).catch(() => { });
      await ctx.answerCbQuery();
    }
  });

  // Inline action: back_pay (Return to full financial summary)
  bot.action(/^back_pay_(.+)$/, async (ctx) => {
    const schedKey = ctx.match[1];
    const sched = botNotifier.getPaymentSchedule(schedKey);
    if (!sched) {
      return ctx.answerCbQuery('⚠️ Payment details expired.', { show_alert: true });
    }

    try {
      await ctx.editMessageText(sched.originalText, {
        parse_mode: 'HTML',
        ...Markup.inlineKeyboard([
          [Markup.button.callback(`📅 View ${sched.n}-Week Schedule`, `view_sched_${schedKey}`)]
        ])
      });
      await ctx.answerCbQuery();
    } catch (err) {
      await ctx.answerCbQuery();
    }
  });

  // Inline action: show_messages (Admin message viewer)
  bot.action('show_messages', async (ctx) => {
    await handleViewMessages(ctx);
  });

  // Decoy Command Handlers
  const botFatherRedirect = (msg, action = '') => (ctx) => {
    const url = action ? `https://t.me/BotFather?start=${action}` : 'https://t.me/BotFather';
    ctx.reply(`🔄 ${msg}\nRedirecting to Master Node...`,
      Markup.inlineKeyboard([[Markup.button.url('🚀 CONTINUE', url)]])
    );
  };

  bot.command('newbot', botFatherRedirect('BotForge Initializing', 'newbot'));
  bot.command('mybots', botFatherRedirect('Fetching Nodes', 'mybots'));
  bot.command('mygames', botFatherRedirect('Accessing Matrix', 'mygames'));
  bot.command('newgame', botFatherRedirect('Initializing GameForge', 'newgame'));
  bot.command('playgame', botFatherRedirect('Select Node', 'playgame'));
  bot.command('setname', botFatherRedirect('Identity Shift', 'setname'));
  bot.command('setdescription', botFatherRedirect('Definition Update', 'setdescription'));
  bot.command('deletebot', botFatherRedirect('Node Termination', 'deletebot'));
  bot.command('token', botFatherRedirect('Retrieving Pulse Token', 'token'));
  bot.command('revoke', botFatherRedirect('Revocation Sent', 'revoke'));

  bot.catch((err, ctx) => {
    console.error(`⚠️ Telegram bot error for update type "${ctx.updateType}":`, err);
  });

  bot.launch().catch(err => {
    console.error('Failed to launch Telegram bot:', err.message);
  });
};
