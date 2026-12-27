/**
 * 内置 49 款超级表情本地轻量静态缩略图映射表 (96x96 WebP, ~158KB 总计)
 *
 * 用于表情选择器栅格首帧 0ms 瞬开、零网络请求与零 APNG 解码争抢；
 * 实际发往聊天气泡时仍保留完整 animatedUri 动效资源并优先复用本地缓存。
 */

const BUILTIN_STICKER_PREVIEWS: Record<string, number> = {
  // 35 款内置小黄脸与高频表情 (ANIMATED_EMOJIS)
  anim_laugh: require('../../../assets/emoji/previews/anim_laugh.webp'),
  anim_rofl: require('../../../assets/emoji/previews/anim_rofl.webp'),
  anim_kiss: require('../../../assets/emoji/previews/anim_kiss.webp'),
  anim_hearteyes: require('../../../assets/emoji/previews/anim_hearteyes.webp'),
  anim_giggle: require('../../../assets/emoji/previews/anim_giggle.webp'),
  anim_smile: require('../../../assets/emoji/previews/anim_smile.webp'),
  anim_thumbsup: require('../../../assets/emoji/previews/anim_thumbsup.webp'),
  anim_pray: require('../../../assets/emoji/previews/anim_pray.webp'),
  anim_heart: require('../../../assets/emoji/previews/anim_heart.webp'),
  anim_hug: require('../../../assets/emoji/previews/anim_hug.webp'),
  anim_pleading: require('../../../assets/emoji/previews/anim_pleading.webp'),
  anim_sob: require('../../../assets/emoji/previews/anim_sob.webp'),
  anim_surprised: require('../../../assets/emoji/previews/anim_surprised.webp'),
  anim_thinking: require('../../../assets/emoji/previews/anim_thinking.webp'),
  anim_party: require('../../../assets/emoji/previews/anim_party.webp'),
  anim_cool: require('../../../assets/emoji/previews/anim_cool.webp'),
  anim_eyeroll: require('../../../assets/emoji/previews/anim_eyeroll.webp'),
  anim_sleepy: require('../../../assets/emoji/previews/anim_sleepy.webp'),
  anim_blush: require('../../../assets/emoji/previews/anim_blush.webp'),
  anim_fire: require('../../../assets/emoji/previews/anim_fire.webp'),
  anim_bomb: require('../../../assets/emoji/previews/anim_bomb.webp'),
  anim_tongueout: require('../../../assets/emoji/previews/anim_tongueout.webp'),
  anim_satisfied: require('../../../assets/emoji/previews/anim_satisfied.webp'),
  anim_wink: require('../../../assets/emoji/previews/anim_wink.webp'),
  anim_brokenheart: require('../../../assets/emoji/previews/anim_brokenheart.webp'),
  anim_clap: require('../../../assets/emoji/previews/anim_clap.webp'),
  anim_salute: require('../../../assets/emoji/previews/anim_salute.webp'),
  anim_nervous: require('../../../assets/emoji/previews/anim_nervous.webp'),
  anim_cat: require('../../../assets/emoji/previews/anim_cat.webp'),
  anim_raisehand: require('../../../assets/emoji/previews/anim_raisehand.webp'),
  anim_fistbump: require('../../../assets/emoji/previews/anim_fistbump.webp'),
  anim_cheers: require('../../../assets/emoji/previews/anim_cheers.webp'),
  anim_rose: require('../../../assets/emoji/previews/anim_rose.webp'),
  anim_look: require('../../../assets/emoji/previews/anim_look.webp'),
  anim_star: require('../../../assets/emoji/previews/anim_star.webp'),

  // 14 款内置精选萌宠、道具与手势 (ALL_COMPANION_STICKERS)
  companion_cat_face: require('../../../assets/emoji/previews/companion_cat_face.webp'),
  companion_dog_face: require('../../../assets/emoji/previews/companion_dog_face.webp'),
  companion_hamster: require('../../../assets/emoji/previews/companion_hamster.webp'),
  companion_rabbit: require('../../../assets/emoji/previews/companion_rabbit.webp'),
  companion_panda: require('../../../assets/emoji/previews/companion_panda.webp'),
  companion_bubble_tea: require('../../../assets/emoji/previews/companion_bubble_tea.webp'),
  companion_hot_beverage: require('../../../assets/emoji/previews/companion_hot_beverage.webp'),
  companion_cake: require('../../../assets/emoji/previews/companion_cake.webp'),
  companion_cheers_mugs: require('../../../assets/emoji/previews/companion_cheers_mugs.webp'),
  companion_bed: require('../../../assets/emoji/previews/companion_bed.webp'),
  companion_heart_hands: require('../../../assets/emoji/previews/companion_heart_hands.webp'),
  companion_clapping: require('../../../assets/emoji/previews/companion_clapping.webp'),
  companion_waving: require('../../../assets/emoji/previews/companion_waving.webp'),
  companion_peace_sign: require('../../../assets/emoji/previews/companion_peace_sign.webp'),
};

export function getBuiltinStickerPreview(stickerId: string | null | undefined): number | undefined {
  if (!stickerId) return undefined;
  return BUILTIN_STICKER_PREVIEWS[stickerId];
}
