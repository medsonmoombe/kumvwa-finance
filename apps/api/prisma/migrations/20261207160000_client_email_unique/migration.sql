-- One email, one client. NULLs stay allowed: a freshly invited client has no
-- email until their profile is completed.
CREATE UNIQUE INDEX "Client_email_key" ON "Client"("email");
