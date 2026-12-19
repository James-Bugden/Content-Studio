-- CS-103 (#264). AI usage feature list: adds 'add_posts' (Add posts: AI splits notes into posts).
-- Additive and idempotent. Deliberately unapplied by the build workflow: until it is applied the
-- ledger refuses the new feature, so the split fails closed while every other screen keeps working.
begin;
alter table public.content_studio_ai_calls drop constraint if exists content_studio_ai_calls_feature_check;
alter table public.content_studio_ai_calls add constraint content_studio_ai_calls_feature_check check
  (feature in ('english_qa','hooks','zh_tw','zh_qa','replies_ideas','replies_rewrite','replies_translation','embeddings',
               'image_check','ascii_sketch','image_render','image_need','bank_image_tags','add_posts'));
commit;
