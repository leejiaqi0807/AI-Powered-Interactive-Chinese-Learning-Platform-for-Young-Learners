-- Admin-configurable AI providers: one optional row per AI feature (a missing row means the server configuration).
-- source CUSTOM uses the saved provider settings, DEFAULT the server configuration (the saved values are kept so
-- switching back is one click), OFF switches the feature off. The secret (an API key or the Tencent SecretKey) is
-- stored encrypted with AES-256-GCM under a key derived from JWT_SECRET ("v1:" + base64(iv, ciphertext, tag));
-- secret_hint is the "…" + last four characters the admin page shows. version is the JPA optimistic-lock version
-- the admin page sends back as its revision.

CREATE TABLE `ai_feature_configs` (
  `feature` enum('CHAT_TUTOR','XIAOMEI_CONVERSATION','QUIZ_GENERATOR','STORY_GENERATOR','LEARNING_PLAN','QUIZ_DRAFT','HANDWRITING_CHECK','PRONUNCIATION_CHECK','LIVE_VIDEO') NOT NULL,
  `source` enum('CUSTOM','DEFAULT','OFF') NOT NULL,
  `provider` varchar(40) DEFAULT NULL,
  `api_base_url` varchar(500) DEFAULT NULL,
  `model_name` varchar(120) DEFAULT NULL,
  `effort` varchar(10) DEFAULT NULL,
  `access_id` varchar(200) DEFAULT NULL,
  `app_id` varchar(20) DEFAULT NULL,
  `deployment_id` varchar(100) DEFAULT NULL,
  `secret_ciphertext` varchar(1024) DEFAULT NULL,
  `secret_hint` varchar(8) DEFAULT NULL,
  `version` bigint NOT NULL,
  `created_at` datetime(6) NOT NULL,
  `updated_at` datetime(6) NOT NULL,
  `updated_by_user_id` bigint DEFAULT NULL,
  PRIMARY KEY (`feature`),
  KEY `idx_ai_feature_configs_updated_by` (`updated_by_user_id`),
  CONSTRAINT `fk_ai_feature_configs_updated_by` FOREIGN KEY (`updated_by_user_id`) REFERENCES `users` (`id`) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
