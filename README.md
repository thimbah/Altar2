# The Altar of Souls — Vercel Backend v3.0

## الخطوات (5 فقط)

### 1. أنشئ حساب Vercel
- ادخل على [vercel.com](https://vercel.com)
- سجل بحساب GitHub (أسهل)

### 2. أنشئ مشروع جديد
- في لوحة التحكم: **Add New → Project**
- اختر **Import Git Repository** (أو استخدم Template)
- ارفع هذا المجلد (`altar-backend`) على GitHub ثم اربطه
- أو استخدم **Deploy from CLI** (انظر الأسفل)

### 3. أضف Environment Variables
في إعدادات المشروع (Settings → Environment Variables)، أضف:

| Variable | Value |
|----------|-------|
| `BOT_TOKEN` | من BotFather |
| `MISTRESS_CHAT_ID` | رقم الميسترس |
| `CHANNEL_ID` | `-100...` القناة |
| `MASTER_PASSWORD` | كلمة سر Master Panel |
| `SPREADSHEET_ID` | ID الـ Spreadsheet |
| `GOOGLE_SERVICE_ACCOUNT_JSON` | محتوى ملف JSON كاملاً |

### 4. اضبط Webhook
بعد النشر، افتح Terminal ونفّذ:
```bash
curl -X POST "https://api.telegram.org/bot<TOKEN>/setWebhook?url=https://your-app.vercel.app/api"
```

### 5. جرب
- افتح الموقع
- اضغط "رفع إثبات"
- أرسل صورة من البوت
- **ستصل فوراً للقناة**

---

## كيف تحصل على Google Service Account JSON

1. اذهب إلى [Google Cloud Console](https://console.cloud.google.com/)
2. أنشئ مشروع جديد
3. فعّل **Google Sheets API**
4. `IAM & Admin → Service Accounts → Create`
5. أنشئ **Key** من نوع JSON → حمّله
6. افتح ملف JSON في Notepad → انسخ الكل
7. الصقه في `GOOGLE_SERVICE_ACCOUNT_JSON`
8. شارك الـ Spreadsheet مع الـ `client_email` (Editor)
