-- Invites now carry the borrower's email onto the client row when the account
-- is created. Accounts completed before that change have no email, so the
-- profile wizard asks for one and any address is accepted. Fill the gap from
-- the invite, newest invite first, and skip addresses another account owns.
UPDATE "Client" AS c
SET email = s.email
FROM (
  SELECT DISTINCT ON (i."clientId") i."clientId", lower(i.email) AS email
  FROM "Invite" AS i
  WHERE i."clientId" IS NOT NULL
    AND i.email <> ''
  ORDER BY i."clientId", i."createdAt" DESC
) AS s
WHERE c.id = s."clientId"
  AND c.email IS NULL
  AND NOT EXISTS (
    SELECT 1 FROM "Client" AS other
    WHERE other.id <> c.id AND lower(other.email) = s.email
  );
