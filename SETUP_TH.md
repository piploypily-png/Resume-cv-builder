# ตั้งค่าการจ่ายเงินจริง (Omise) — CVBuilder

ระบบมี 2 ส่วน: หน้าเว็บ (index.html) + เซิร์ฟเวอร์เล็ก ๆ (โฟลเดอร์ api/) ที่คุยกับ Omise
บัตร = ตัดเงินอัตโนมัติทุกสัปดาห์ 129 บาท · PromptPay = จ่ายทีละ 7 วัน (ไม่ต่ออัตโนมัติ)

## 1. สมัคร Omise
1. สมัครที่ dashboard.omise.co แล้วยืนยันตัวตนร้านค้า (KYC) ให้ผ่าน
2. เปิดใช้ PromptPay ในแดชบอร์ด (Settings → Payment methods)
3. คัดลอก Keys: Public key (pkey_...) และ Secret key (skey_...)
   - เริ่มด้วย **Test keys** ก่อน (pkey_test_ / skey_test_) แล้วค่อยเปลี่ยนเป็น Live

## 2. ใส่ Public key ในหน้าเว็บ
เปิด index.html ค้นหา `pkey:''` แล้วใส่คีย์ เช่น `pkey:'pkey_test_xxx'`
(Public key ใส่ในหน้าเว็บได้ปลอดภัย — **ห้าม** ใส่ Secret key ในหน้าเว็บเด็ดขาด)

## 3. Deploy ขึ้น Vercel
1. อัปโหลดทั้งโฟลเดอร์ (index.html, api/, package.json) — ผ่าน GitHub หรือ `vercel deploy`
2. Storage → Marketplace → เพิ่ม **Upstash Redis** แล้วผูกกับโปรเจกต์ (ตัวแปรเชื่อมต่อจะถูกตั้งให้อัตโนมัติ)
3. Settings → Environment Variables เพิ่ม:
   - `OMISE_SECRET_KEY` = skey_...
   - `SITE_URL` = https://โดเมนของคุณ (ไม่มี / ท้าย)
4. Redeploy อีกครั้งให้ตัวแปรมีผล

## 4. ตั้ง Webhook ใน Omise
Dashboard → Webhooks → ใส่ `https://โดเมนของคุณ/api/webhook`
(ใช้รับแจ้งการตัดเงินรายสัปดาห์ ระบบจะตรวจสอบกับ Omise ซ้ำทุกครั้ง จึงปลอมไม่ได้)

## 5. ทดสอบ (โหมด Test)
- บัตรทดสอบ: 4242 4242 4242 4242, วันหมดอายุอนาคต, CVV ใดก็ได้
- PromptPay: สแกนไม่ได้จริงในโหมดทดสอบ — กด "Mark as paid" ที่ charge ในแดชบอร์ด Omise
- ทดสอบครบแล้วค่อยเปลี่ยนเป็น Live keys (ทั้ง pkey ใน index.html และ OMISE_SECRET_KEY)

## 6. อัปเดตรอบนี้ (ระบบบัญชี + กล่อง Request)
1. ใส่ Public key ใน index.html ใหม่อีกครั้ง (ค้นหา `pkey:''`) เพราะไฟล์ใหม่ยังเป็นค่าว่าง
2. อัปโหลดทั้งโฟลเดอร์ทับของเดิม (มีไฟล์ใหม่ใน api/: auth.js, me.js, feedback.js)
3. Vercel → Settings → Environment Variables เพิ่ม `ADMIN_KEY` = รหัสลับยาว ๆ ที่คุณตั้งเอง
4. Redeploy
5. อ่านข้อความที่ผู้ใช้ส่งมาผ่านปุ่ม Request (♡) ได้ที่ `https://โดเมนของคุณ/api/feedback?admin=ADMIN_KEY ของคุณ`

ระบบบัญชี: ผู้ใช้สมัครด้วยอีเมล + รหัสผ่าน (เก็บแบบเข้ารหัส scrypt ไม่มีใครเห็นรหัสจริง)
CV และ Library จะซิงก์ขึ้นบัญชีอัตโนมัติ เปิดเครื่องไหนก็เจอ และ Pro ผูกกับบัญชี ไม่ต้องใช้ member key แล้ว
ยังไม่มีระบบ "ลืมรหัสผ่าน" ทางอีเมล (ต้องมีบริการส่งอีเมลก่อน) ตอนนี้ให้ผู้ใช้ส่งคำขอผ่าน Request (♡)

## ข้อควรรู้
- ทดลองฟรี 1 วัน นับต่อเบราว์เซอร์
- หลังจ่าย ลูกค้าจะได้ "Member key" (cvb_...) ใช้ปลดล็อก Pro บนเครื่องอื่นได้
- การล็อก Pro ทำฝั่งเบราว์เซอร์ คนที่ชำนาญโค้ดอาจเลี่ยงได้ (เหมาะกับแอปที่ไม่มีระบบล็อกอิน)
- ใน claude.ai artifact ปุ่มจ่ายจะขึ้นว่ายังไม่พร้อม เพราะต้องมีเซิร์ฟเวอร์ /api — ต้องใช้บนเว็บที่ deploy แล้วเท่านั้น
