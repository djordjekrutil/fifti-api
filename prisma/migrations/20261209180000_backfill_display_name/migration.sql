-- Users without a name take the nickname of their earliest membership.
UPDATE "User" AS u
SET "displayName" = LEFT(m."nickname", 40)
FROM (
  SELECT DISTINCT ON ("userId") "userId", "nickname"
  FROM "Member"
  WHERE "userId" IS NOT NULL
  ORDER BY "userId", "joinedAt" ASC
) AS m
WHERE u."id" = m."userId" AND u."displayName" IS NULL;
