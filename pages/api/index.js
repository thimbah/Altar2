// ═══════════════════════════════════════════════════════════════════════════════
// THE ALTAR OF SOULS — Vercel Backend v3.0
// Ready-to-deploy. Zero config needed after env vars.
// ═══════════════════════════════════════════════════════════════════════════════

const { google } = require('googleapis');

// ─── CONFIG ───────────────────────────────────────────────────────────────────
const CONFIG = {
  BOT_TOKEN: process.env.BOT_TOKEN,
  MISTRESS_CHAT_ID: process.env.MISTRESS_CHAT_ID,
  CHANNEL_ID: process.env.CHANNEL_ID,
  MASTER_PASSWORD: process.env.MASTER_PASSWORD,
  SPREADSHEET_ID: process.env.SPREADSHEET_ID,
};

const TG_API = 'https://api.telegram.org/bot' + CONFIG.BOT_TOKEN;

// Google Sheets Auth
let sheets;
try {
  const serviceAccount = JSON.parse(process.env.GOOGLE_SERVICE_ACCOUNT_JSON);
  const jwtClient = new google.auth.JWT(
    serviceAccount.client_email,
    null,
    serviceAccount.private_key.replace(/\\n/g, '\n'),
    ['https://www.googleapis.com/auth/spreadsheets']
  );
  sheets = google.sheets({ version: 'v4', auth: jwtClient });
} catch (e) {
  console.error('Google auth failed:', e.message);
}

// ─── CORS HEADERS ─────────────────────────────────────────────────────────────
function setCors(res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
}

// ═══════════════════════════════════════════════════════════════════════════════
// MAIN HANDLER
// ═══════════════════════════════════════════════════════════════════════════════

export default async function handler(req, res) {
  setCors(res);
  if (req.method === 'OPTIONS') return res.status(200).end();

  // ── Telegram Webhook (POST JSON) ────────────────────────────
  if (req.method === 'POST') {
    const update = req.body;
    console.log('Webhook update_id:', update?.update_id);

    if (update.callback_query) {
      await handleCallbackQuery(update.callback_query);
      return res.status(200).send('OK');
    }

    if (update.message?.text?.startsWith('/start')) {
      await handleStartCommand(update.message);
      return res.status(200).send('OK');
    }

    if (update.message?.photo || update.message?.video || update.message?.document) {
      await handleMediaUpload(update.message);
      return res.status(200).send('OK');
    }

    return res.status(200).send('OK');
  }

  // ── Frontend API (GET / JSONP) ──────────────────────────────
  if (req.method === 'GET') {
    const { action, callback } = req.query;
    let result = { success: false, message: 'Unknown action' };

    try {
      switch (action) {
        case 'signup': result = await handleSignup(req.query); break;
        case 'login': result = await handleLogin(req.query); break;
        case 'getLevel': result = await handleGetLevel(req.query); break;
        case 'getPendingReviews': result = await handleGetPendingReviews(req.query); break;
        case 'reviewTask': result = await handleReviewTask(req.query); break;
        case 'getUserStats': result = await handleGetUserStats(req.query); break;
        case 'leaderboard': result = await handleGetLeaderboard(); break;
        case 'getUploadLink': result = await handleGetUploadLink(req.query); break;
        case 'test': result = await runSelfTest(); break;
        default: result = { success: false, message: 'Unknown: ' + action };
      }
    } catch (err) {
      console.error('API Error:', err);
      result = { success: false, message: err.message };
    }

    const js = `${callback || 'callback'}(${JSON.stringify(result)});`;
    res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
    return res.status(200).send(js);
  }

  res.status(405).send('Method Not Allowed');
}

// ═══════════════════════════════════════════════════════════════════════════════
// TELEGRAM HANDLERS
// ═══════════════════════════════════════════════════════════════════════════════

async function handleStartCommand(message) {
  const parts = message.text.split(' ');
  const payload = parts[1] || '';
  const chatId = message.chat.id;

  if (payload.startsWith('UPLOAD_')) {
    const token = payload.replace('UPLOAD_', '');
    const tokens = await getSheetData('UploadTokens');
    let found = false;

    for (let i = 1; i < tokens.length; i++) {
      if (String(tokens[i][0]) === token) {
        found = true;
        if (tokens[i][5] === 'true') {
          await sendTelegramMessage(chatId, '❌ هذه الجلسة منتهية.');
        } else if (!tokens[i][3]) {
          await updateSheetCell('UploadTokens', i + 1, 4, String(chatId));
          await sendTelegramMessage(chatId, '✅ تم ربط الجلسة. أرسل الإثبات الآن.');
        } else if (String(tokens[i][3]) === String(chatId)) {
          await sendTelegramMessage(chatId, '⏳ الجلسة مربوطة. أرسل الإثبات.');
        }
        break;
      }
    }

    if (!found) await sendTelegramMessage(chatId, '❌ رمز غير صالح.');
  } else {
    if (String(chatId) !== String(CONFIG.MISTRESS_CHAT_ID)) {
      await sendTelegramMessage(chatId, '👋 مرحباً بك في مذبح الأرواح.\nابدأ من الموقع.');
    }
  }
}

async function handleMediaUpload(message) {
  const chatId = message.chat.id;
  console.log('Media from:', chatId);

  // Find active token
  const tokens = await getSheetData('UploadTokens');
  let found = null;
  let rowIndex = -1;

  for (let i = 1; i < tokens.length; i++) {
    if (String(tokens[i][3]) === String(chatId) && tokens[i][5] !== 'true') {
      found = { token: tokens[i][0], userId: tokens[i][1], taskId: tokens[i][2] };
      rowIndex = i + 1;
      break;
    }
  }

  if (!found) {
    await sendTelegramMessage(chatId, '❌ لا توجد جلسة نشطة. ابدأ من الموقع.');
    return;
  }

  // Extract file_id
  let fileId = '';
  let method = 'sendDocument';

  if (message.photo) {
    fileId = message.photo[message.photo.length - 1].file_id;
    method = 'sendPhoto';
  } else if (message.video) {
    fileId = message.video.file_id;
    method = 'sendVideo';
  } else if (message.document) {
    fileId = message.document.file_id;
  }

  const reviewId = 'R' + Date.now();
  const now = new Date().toISOString();

  const caption = '🔍 <b>New Proof Review</b>\n\n' +
                  '👤 <b>Slave:</b> ' + found.userId + '\n' +
                  '📋 <b>Task:</b> ' + found.taskId + '\n' +
                  '🆔 <b>Review ID:</b> <code>' + reviewId + '</code>';

  const inlineKeyboard = {
    inline_keyboard: [[
      { text: '✅ Accept', callback_data: 'A:' + reviewId },
      { text: '❌ Reject', callback_data: 'R:' + reviewId }
    ]]
  };

  // Build payload
  const payload = {
    chat_id: CONFIG.CHANNEL_ID,
    caption,
    parse_mode: 'HTML',
    reply_markup: inlineKeyboard
  };
  payload[method === 'sendPhoto' ? 'photo' : (method === 'sendVideo' ? 'video' : 'document')] = fileId;

  // Forward to channel
  console.log('Forwarding via', method);
  const fwdRes = await fetch(TG_API + '/' + method, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload)
  });
  const fwdJson = await fwdRes.json();
  console.log('Forward result:', fwdJson.ok ? 'SUCCESS' : fwdJson.description);

  if (!fwdJson.ok) {
    await sendTelegramMessage(chatId, '❌ فشل الإرسال: ' + fwdJson.description);
    return;
  }

  const channelMsgId = fwdJson.result.message_id;

  // Get file URL
  let directUrl = '';
  try {
    const fileRes = await fetch(TG_API + '/getFile?file_id=' + fileId);
    const fileJson = await fileRes.json();
    if (fileJson.ok) {
      directUrl = 'https://api.telegram.org/file/bot' + CONFIG.BOT_TOKEN + '/' + fileJson.result.file_path;
    }
  } catch (e) { console.log('getFile failed:', e.message); }

  // Save to DB
  await appendSheetRow('PendingReviews', [reviewId, found.userId, found.taskId, fileId, directUrl, chatId, 'pending', now, '', '', channelMsgId]);
  await updateSheetCell('UploadTokens', rowIndex, 6, 'true');

  // Confirm
  await sendTelegramMessage(chatId, '✅ <b>تم استلام الإثبات!</b>\nReview ID: ' + reviewId);

  if (String(chatId) !== String(CONFIG.MISTRESS_CHAT_ID)) {
    await notifyMistress('📎 New Proof\nReview: ' + reviewId + '\nSlave: ' + found.userId);
  }
}

async function handleCallbackQuery(callbackQuery) {
  const data = callbackQuery.data || '';
  const fromId = callbackQuery.from.id;
  const queryId = callbackQuery.id;

  // Security
  if (String(fromId) !== String(CONFIG.MISTRESS_CHAT_ID)) {
    await fetch(TG_API + '/answerCallbackQuery', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ callback_query_id: queryId, text: '⛔ Unauthorized', show_alert: true })
    });
    return;
  }

  const parts = data.split(':');
  const action = parts[0] === 'A' ? 'accept' : 'reject';
  const reviewId = parts[1];

  const result = await processReview(reviewId, action, 'Mistress');

  await fetch(TG_API + '/answerCallbackQuery', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      callback_query_id: queryId,
      text: result.success ? (action === 'accept' ? '✅ Approved' : '❌ Rejected') : '⚠️ ' + result.message
    })
  });
}

// ═══════════════════════════════════════════════════════════════════════════════
// REVIEW SYSTEM
// ═══════════════════════════════════════════════════════════════════════════════

async function processReview(reviewId, action, reviewerId) {
  const reviews = await getSheetData('PendingReviews');
  let reviewRow = -1;
  let reviewData = null;

  for (let i = 1; i < reviews.length; i++) {
    if (reviews[i][0] === reviewId) {
      reviewRow = i + 1;
      reviewData = reviews[i];
      break;
    }
  }

  if (!reviewData || reviewData[6] !== 'pending') {
    return { success: false, message: 'Review not found or processed' };
  }

  const userId = reviewData[1];
  const taskId = reviewData[2];
  const slaveChatId = reviewData[5];
  const channelMsgId = reviewData[10] || '';
  const now = new Date().toISOString();

  await updateSheetCell('PendingReviews', reviewRow, 7, action === 'accept' ? 'approved' : 'rejected');
  await updateSheetCell('PendingReviews', reviewRow, 9, now);
  await updateSheetCell('PendingReviews', reviewRow, 10, reviewerId);

  const users = await getSheetData('Users');
  let userRow = -1;
  let userData = null;
  for (let i = 1; i < users.length; i++) {
    if (users[i][0] === userId) { userRow = i + 1; userData = users[i]; break; }
  }

  if (!userData) return { success: false, message: 'User not found' };

  const taskMatch = taskId.match(/lv(\d+)_/);
  const levelNum = taskMatch ? parseInt(taskMatch[1]) : 1;
  const taskPoints = 10;

  if (action === 'accept') {
    const currentPoints = parseInt(userData[5]) || 0;
    const newPoints = currentPoints + taskPoints;
    const completedStr = userData[4] || '';
    const newCompleted = completedStr ? completedStr + ',' + taskId : taskId;

    await updateSheetCell('Users', userRow, 5, newCompleted);
    await updateSheetCell('Users', userRow, 6, newPoints);

    if (channelMsgId) {
      await fetch(TG_API + '/editMessageCaption', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          chat_id: CONFIG.CHANNEL_ID,
          message_id: channelMsgId,
          caption: '✅ <b>APPROVED</b>\n\n👤 Slave: ' + userId + '\n📋 Task: ' + taskId,
          parse_mode: 'HTML'
        })
      });
    }

    if (slaveChatId) {
      await sendTelegramMessage(slaveChatId, '✅ <b>تم قبول إثباتك!</b>\nReview: ' + reviewId + '\nPoints: +' + taskPoints);
    }

    await notifyMistress('✅ Proof Accepted\nSlave: ' + userId + '\nTask: ' + taskId);
    return { success: true, message: 'Approved', pointsEarned: taskPoints };

  } else {
    const currentPoints = parseInt(userData[5]) || 0;
    const penalty = taskPoints * 2;
    const newPoints = Math.max(0, currentPoints - penalty);

    await updateSheetCell('Users', userRow, 6, newPoints);

    if (channelMsgId) {
      await fetch(TG_API + '/editMessageCaption', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          chat_id: CONFIG.CHANNEL_ID,
          message_id: channelMsgId,
          caption: '❌ <b>REJECTED</b>\n\n👤 Slave: ' + userId + '\n📋 Task: ' + taskId + '\n➖ Penalty: -' + penalty,
          parse_mode: 'HTML'
        })
      });
    }

    if (slaveChatId) {
      await sendTelegramMessage(slaveChatId, '❌ <b>تم رفض إثباتك</b>\nReview: ' + reviewId + '\nPenalty: -' + penalty);
    }

    await notifyMistress('❌ Proof Rejected\nSlave: ' + userId + '\nPenalty: -' + penalty);
    return { success: true, message: 'Rejected', penalty };
  }
}

// ═══════════════════════════════════════════════════════════════════════════════
// GOOGLE SHEETS HELPERS
// ═══════════════════════════════════════════════════════════════════════════════

async function getSheetData(sheetName) {
  if (!sheets) return [];
  try {
    const res = await sheets.spreadsheets.values.get({
      spreadsheetId: CONFIG.SPREADSHEET_ID,
      range: sheetName + '!A1:Z1000'
    });
    return res.data.values || [];
  } catch (e) {
    console.error('getSheetData error:', e.message);
    return [];
  }
}

async function appendSheetRow(sheetName, row) {
  if (!sheets) return;
  try {
    await sheets.spreadsheets.values.append({
      spreadsheetId: CONFIG.SPREADSHEET_ID,
      range: sheetName + '!A1',
      valueInputOption: 'RAW',
      requestBody: { values: [row] }
    });
  } catch (e) {
    console.error('appendSheetRow error:', e.message);
  }
}

async function updateSheetCell(sheetName, row, col, value) {
  if (!sheets) return;
  try {
    const range = sheetName + '!' + String.fromCharCode(64 + col) + row;
    await sheets.spreadsheets.values.update({
      spreadsheetId: CONFIG.SPREADSHEET_ID,
      range,
      valueInputOption: 'RAW',
      requestBody: { values: [[value]] }
    });
  } catch (e) {
    console.error('updateSheetCell error:', e.message);
  }
}

// ═══════════════════════════════════════════════════════════════════════════════
// TELEGRAM HELPERS
// ═══════════════════════════════════════════════════════════════════════════════

async function sendTelegramMessage(chatId, text) {
  try {
    await fetch(TG_API + '/sendMessage', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat_id: chatId, text, parse_mode: 'HTML' })
    });
  } catch (e) { console.error('sendMessage error:', e.message); }
}

async function notifyMistress(text) {
  if (!CONFIG.MISTRESS_CHAT_ID) return;
  await sendTelegramMessage(CONFIG.MISTRESS_CHAT_ID, text);
}

// ═══════════════════════════════════════════════════════════════════════════════
// FRONTEND API HANDLERS
// ═══════════════════════════════════════════════════════════════════════════════

async function handleSignup(params) {
  const nickname = (params.nickname || '').trim();
  if (!nickname || nickname.length < 2 || nickname.length > 30) {
    return { success: false, message: 'Nickname must be 2-30 characters' };
  }

  const userId = 'USR' + Date.now() + Math.floor(Math.random() * 1000);
  const password = generatePassword(12);
  const now = new Date().toISOString();

  await appendSheetRow('Users', [userId, password, nickname, 1, '', 0, now, '', '']);
  await notifyMistress('🔔 New Slave\nID: ' + userId + '\nNickname: ' + nickname);

  return { success: true, userId, password, nickname, level: 1, points: 0 };
}

async function handleLogin(params) {
  const userId = (params.userId || '').trim();
  const password = (params.password || '').trim();
  if (!userId || !password) return { success: false, message: 'Missing credentials' };

  const users = await getSheetData('Users');
  for (let i = 1; i < users.length; i++) {
    if (users[i][0] === userId && users[i][1] === password) {
      const bannedUntil = users[i][7];
      if (bannedUntil && new Date(bannedUntil) > new Date()) {
        return { success: false, message: 'Banned until ' + bannedUntil, banned: true, bannedUntil };
      }
      return {
        success: true,
        userId: users[i][0],
        nickname: users[i][2],
        level: parseInt(users[i][3]) || 1,
        completedTasks: users[i][4] ? users[i][4].split(',') : [],
        points: parseInt(users[i][5]) || 0
      };
    }
  }
  return { success: false, message: 'Invalid credentials' };
}

async function handleGetLevel(params) {
  const levelNum = parseInt(params.level) || 1;
  return { success: true, level: levelNum, tasks: [], pointsRequired: Math.floor(10 + levelNum * 1.5), completedTasks: [], stage: Math.ceil(levelNum / 10) };
}

async function handleGetPendingReviews(params) {
  const pwd = (params.masterPassword || '').trim();
  if (pwd !== CONFIG.MASTER_PASSWORD) return { authorized: false, message: 'Unauthorized' };

  const reviews = await getSheetData('PendingReviews');
  const pending = [];
  for (let i = 1; i < reviews.length; i++) {
    if (reviews[i][6] === 'pending') {
      pending.push({
        reviewId: reviews[i][0],
        userId: reviews[i][1],
        taskId: reviews[i][2],
        fileId: reviews[i][3],
        mediaUrl: reviews[i][4],
        timestamp: reviews[i][7]
      });
    }
  }
  return { success: true, reviews: pending };
}

async function handleReviewTask(params) {
  const pwd = (params.masterPassword || '').trim();
  if (pwd !== CONFIG.MASTER_PASSWORD) return { authorized: false, message: 'Unauthorized' };
  return await processReview(params.reviewId, params.reviewAction, params.reviewerId || 'Mistress');
}

async function handleGetUserStats(params) {
  const userId = params.userId;
  if (!userId) return { success: false, message: 'User ID required' };

  const users = await getSheetData('Users');
  for (let i = 1; i < users.length; i++) {
    if (users[i][0] === userId) {
      const level = parseInt(users[i][3]) || 1;
      const points = parseInt(users[i][5]) || 0;
      const req = Math.floor(10 + level * 1.5);
      return {
        success: true,
        userId: users[i][0],
        nickname: users[i][2],
        level,
        points,
        pointsRequired: req,
        completedTasks: users[i][4] ? users[i][4].split(',') : [],
        progress: Math.min(100, Math.round((points / req) * 100)),
        banned: users[i][7] && new Date(users[i][7]) > new Date(),
        bannedUntil: users[i][7]
      };
    }
  }
  return { success: false, message: 'User not found' };
}

async function handleGetLeaderboard() {
  const users = await getSheetData('Users');
  const list = [];
  for (let i = 1; i < users.length; i++) {
    list.push({ userId: users[i][0], nickname: users[i][2], level: parseInt(users[i][3]) || 1, points: parseInt(users[i][5]) || 0 });
  }
  list.sort((a, b) => b.level - a.level || b.points - a.points);
  return { success: true, leaderboard: list.slice(0, 20) };
}

async function handleGetUploadLink(params) {
  const userId = params.userId;
  const taskId = params.taskId;
  if (!userId || !taskId) return { success: false, message: 'Missing parameters' };

  const token = generatePassword(6).toUpperCase();
  await appendSheetRow('UploadTokens', [token, userId, taskId, '', new Date().toISOString(), 'false']);

  const botRes = await fetch(TG_API + '/getMe');
  const botJson = await botRes.json();
  const botUsername = botJson.ok ? botJson.result.username : 'YourBot';

  return { success: true, token, deepLink: 'https://t.me/' + botUsername + '?start=UPLOAD_' + token };
}

async function runSelfTest() {
  const results = { timestamp: new Date().toISOString(), telegramBot: false, channel: false, spreadsheet: false };

  try {
    const botRes = await fetch(TG_API + '/getMe');
    const botJson = await botRes.json();
    results.telegramBot = botJson.ok;
    if (botJson.ok) results.botName = botJson.result.username;
  } catch (e) { results.telegramBotError = e.message; }

  try {
    const chRes = await fetch(TG_API + '/getChat?chat_id=' + CONFIG.CHANNEL_ID);
    const chJson = await chRes.json();
    results.channel = chJson.ok;
  } catch (e) { results.channelError = e.message; }

  try {
    const data = await getSheetData('Users');
    results.spreadsheet = data.length > 0;
  } catch (e) { results.spreadsheetError = e.message; }

  return { success: results.telegramBot && results.channel, results, message: 'Vercel backend v3.0 active.' };
}

// ═══════════════════════════════════════════════════════════════════════════════
// UTILS
// ═══════════════════════════════════════════════════════════════════════════════

function generatePassword(length) {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789!@#$%';
  let pass = '';
  for (let i = 0; i < length; i++) pass += chars.charAt(Math.floor(Math.random() * chars.length));
  return pass;
}
