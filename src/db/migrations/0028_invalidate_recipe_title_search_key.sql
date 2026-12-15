CREATE TRIGGER `Recipe_invalidate_title_search_key`
AFTER UPDATE OF `title` ON `Recipe`
WHEN NEW.`title` IS NOT OLD.`title`
  AND NEW.`titleSearchKey` IS OLD.`titleSearchKey`
  AND NEW.`titleSearchKey` IS NOT NULL
BEGIN
  UPDATE `Recipe` SET `titleSearchKey` = NULL WHERE `id` = NEW.`id`;
END;
