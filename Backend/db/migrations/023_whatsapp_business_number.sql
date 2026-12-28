-- Actual WhatsApp business number (E.164 digits) used to build wa.me
-- click-to-chat links for the cash requirement register.
ALTER TABLE companies
  ADD COLUMN IF NOT EXISTS whatsapp_business_number text;
