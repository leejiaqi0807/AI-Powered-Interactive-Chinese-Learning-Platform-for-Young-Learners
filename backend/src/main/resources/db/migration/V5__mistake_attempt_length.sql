-- A learner can select the sentence (100), a space and all distractors (255).
ALTER TABLE learning_mistakes MODIFY COLUMN your_answer VARCHAR(356) DEFAULT NULL;
