-- 006_gifts.sql — items one member gives to another. The giver's sheet drops the item when the gift is sent; the row
-- holds it until the recipient adds it to one of their characters (accepted) or turns it down (declined). A declined
-- or still-waiting gift can be taken back by the giver (returned). `data` is the item exactly as the giver's sheet
-- stored it (opaque JSON, like characters.data): the server never interprets it.
--
-- Run ONCE against an existing database:
--   mysql -h <host> -u <user> -p <db> < db/migrations/006_gifts.sql
-- (Fresh installs get the table from db/schema.sql already.)
CREATE TABLE IF NOT EXISTS gifts (
  id              BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  from_user_id    BIGINT UNSIGNED NOT NULL,
  to_user_id      BIGINT UNSIGNED NOT NULL,
  from_slug       VARCHAR(80)  NOT NULL DEFAULT '',     -- the giving character's storage key
  from_character  VARCHAR(191) NOT NULL DEFAULT '',     -- its street name, for display
  category        VARCHAR(16)  NOT NULL,                -- weapons | armor | gear | augments | decks | ...
  item_name       VARCHAR(191) NOT NULL DEFAULT '',
  data            MEDIUMTEXT   NOT NULL,                -- the item entry JSON (opaque)
  status          ENUM('pending','accepted','declined','returned') NOT NULL DEFAULT 'pending',
  created_at      DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  resolved_at     DATETIME     NULL DEFAULT NULL,
  PRIMARY KEY (id),
  KEY idx_to (to_user_id, status),
  KEY idx_from (from_user_id, status),
  CONSTRAINT fk_gifts_from FOREIGN KEY (from_user_id) REFERENCES users (id) ON DELETE CASCADE,
  CONSTRAINT fk_gifts_to   FOREIGN KEY (to_user_id)   REFERENCES users (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
