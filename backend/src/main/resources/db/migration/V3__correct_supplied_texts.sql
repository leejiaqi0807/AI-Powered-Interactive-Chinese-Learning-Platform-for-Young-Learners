-- Corrects supplied texts that existing installations have stored. New installations are still empty here and receive
-- the corrected texts from the seeders. Each statement matches the exact supplied text, so admins' own wording stays.

-- "may, can" for 可以 also fitted another choice of the same question, "can (able to now)".
UPDATE `learn_questions`
SET `choices` = REPLACE(`choices`, '"may, can"', '"may (permission)"'),
    `explanation` = REPLACE(`explanation`, 'may, can', 'may (permission)'),
    `meaning` = 'may (permission)',
    `answer` = 'may (permission)'
WHERE `question_kind` = 'MEANING' AND `hanzi` = '可以' AND `answer` = 'may, can';

-- The copy of that question on learners' Revision lists.
UPDATE `learning_mistakes`
SET `choices` = REPLACE(`choices`, '"may, can"', '"may (permission)"'),
    `explanation` = REPLACE(`explanation`, 'may, can', 'may (permission)'),
    `meaning` = 'may (permission)',
    `answer` = 'may (permission)'
WHERE `mistake_source` = 'LEARN' AND `question_kind` = 'MEANING' AND `hanzi` = '可以' AND `answer` = 'may, can';

-- 发票 in the taxi lesson of the course library: the matching game and the quiz, next to 停车 "stop the car".
UPDATE `matching_game_items` `item`
JOIN `matching_game_items` `sibling` ON `sibling`.`matching_game_id` = `item`.`matching_game_id`
  AND `sibling`.`left_text` = '停车' AND `sibling`.`right_text` = 'stop the car'
SET `item`.`right_text` = 'receipt'
WHERE `item`.`left_text` = '发票' AND `item`.`right_text` = 'invoice';

UPDATE `quiz_options` `choice`
JOIN `quiz_options` `sibling` ON `sibling`.`question_id` = `choice`.`question_id`
  AND `sibling`.`option_text` = 'stop the car'
SET `choice`.`option_text` = 'receipt'
WHERE `choice`.`option_text` = 'invoice';

UPDATE `quiz_questions`
SET `explanation` = '发票 (fāpiào) — receipt'
WHERE `question_type` = 'CHOOSE_PINYIN' AND `explanation` = '发票 (fāpiào) — invoice';

-- The wrong answer mǐnzì for 名字 differs in its ending too, not only in its tones.
UPDATE `level_check_options`
SET `explanation` = 'The first syllable ends in -ng: míng, then a light zi'
WHERE `option_text` = 'mǐnzì' AND `explanation` = 'Check the tones: míng, then a light zi';
