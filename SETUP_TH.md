# ตั้งค่าการจ่ายเงินจริง (Stripe) — CVBuilder

ระบบมี 2 ส่วน: หน้าเว็บ (index.html) + เซิร์ฟเวอร์เล็ก ๆ (โฟลเดอร์ `api/` ตัวพิมพ์เล็ก) ที่คุยกับ Stripe
บัตร = ตัดเงินอัตโนมัติทุกสัปดาห์ 129 บาท · PromptPay = จ่ายทีละ 7 วัน (ไม่ต่ออัตโนมัติ)
ลูกค้ากดจ่าย → ไปหน้าชำระเงินของ Stripe → จ่ายเสร็จกลับมาที่เว็บ แล้ว Pro ปลดล็อกเอง
หน้าเว็บไม่ต้องใส่คีย์ใด ๆ คีย์ทั้งหมดอยู่ใน Vercel เท่านั้น

## 1. ตั้งค่า Stripe
1. dashboard.stripe.com → ยืนยันบัญชีร้านค้า (ประเทศไทย)
2. Settings → Payment methods → เปิด **Cards** และ **PromptPay**
3. Developers → API keys → คัดลอก **Secret key** (sk_test_... ตอนทดสอบ / sk_live_... ตอนใช้จริง)
   - **ห้าม** ใส่ Secret key ในหน้าเว็บ หรือส่งให้ใครในแชตเด็ดขาด

## 2. ตั้ง Webhook ใน Stripe
Developers → Webhooks → Add endpoint
- URL: `https://โดเมนของคุณ/api/webhook`
- Events ที่ต้องเลือก:
  - `checkout.session.completed`
  - `checkout.session.async_payment_succeeded`
  - `invoice.paid`
  - `customer.subscription.updated`
  - `customer.subscription.deleted`
- กดบันทึก แล้วคัดลอก **Signing secret** (whsec_...)
(เซิร์ฟเวอร์ตรวจลายเซ็นทุกครั้ง คนอื่นปลอมแจ้งการจ่ายเงินไม่ได้)

## 3. Vercel → Settings → Environment Variables
- `STRIPE_SECRET_KEY` = sk_...
- `STRIPE_WEBHOOK_SECRET` = whsec_...
- `SITE_URL` = https://โดเมนของคุณ (ไม่มี / ท้าย) — ไม่ใส่ก็ได้ ระบบจะใช้โดเมนที่เปิดอยู่
- `ADMIN_KEY` = รหัสลับยาว ๆ ที่ตั้งเอง (ไว้อ่านข้อความจากปุ่ม Support)
- Redis: Storage → Marketplace → **Upstash Redis** แล้วผูกกับโปรเจกต์ (ตัวแปรตั้งให้อัตโนมัติ)
- ลบ `OMISE_SECRET_KEY` เดิมออกได้เลย
แล้ว **Redeploy** ให้ตัวแปรมีผล

## 4. ทดสอบ (โหมด Test)
- บัตรทดสอบ: 4242 4242 4242 4242, วันหมดอายุอนาคต, CVC ใดก็ได้
- PromptPay ในโหมดทดสอบ: หน้า Stripe มีปุ่มจำลองว่าจ่ายสำเร็จ
- ทดสอบครบแล้วเปลี่ยนเป็น Live: เปลี่ยน `STRIPE_SECRET_KEY` เป็น sk_live_ และสร้าง Webhook ใหม่ในโหมด Live แล้วใส่ whsec_ ตัวใหม่ → Redeploy

## 5. อื่น ๆ
- อ่านข้อความจากผู้ใช้: `https://โดเมนของคุณ/api/feedback?admin=ADMIN_KEY ของคุณ`
- ระบบบัญชี: อีเมล + รหัสผ่าน (เข้ารหัส scrypt) CV และ Pro ผูกกับบัญชี ใช้ได้ทุกเครื่อง
- ยกเลิกต่ออายุ: ลูกค้ากด Cancel auto-renew ในแอป → Pro อยู่ถึงสิ้นสัปดาห์ที่จ่ายแล้ว
- ทดลองฟรี 1 วัน
- โฟลเดอร์ต้องชื่อ `api` (ตัวเล็ก) — ถ้าเป็น `API` Vercel จะหาไม่เจอ และแอปจะขึ้นว่า "This works on the live website only"
