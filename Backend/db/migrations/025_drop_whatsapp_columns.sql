-- The WhatsApp Cloud API integration was removed in favour of public
-- request links; these columns are no longer used.

ALTER TABLE companies DROP COLUMN IF EXISTS whatsapp_phone_number_id;
ALTER TABLE companies DROP COLUMN IF EXISTS whatsapp_business_number;
ALTER TABLE cash_requirements DROP COLUMN IF EXISTS whatsapp_message_id;
