-- "Continue with Google" for passengers. The Google account (its stable "sub" identifier) is linked to
-- a passenger account once the person has confirmed their phone number by SMS code; the phone number
-- stays the passenger's identity everywhere else (tickets, USSD, station desks).
ALTER TABLE "users" ADD COLUMN "google_sub" varchar(255);
CREATE UNIQUE INDEX "users_google_sub_key" ON "users" ("google_sub") WHERE "google_sub" IS NOT NULL;
COMMENT ON COLUMN "users"."google_sub" IS 'Google account linked for "Continue with Google" (the ID token''s sub)';
COMMENT ON COLUMN "verification_codes"."type" IS 'registration | password_reset | phone_change | google_link';
