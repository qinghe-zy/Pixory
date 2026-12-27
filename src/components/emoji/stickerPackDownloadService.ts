/**
 * 按需下载扩展表情包服务 (Sticker Pack On-Demand Download Service)
 *
 * 核心设计：
 * 1. 预置四大主题扩展包，每包包含 30~35 款高精度微动效表情，以经典小黄脸为主体；
 * 2. 状态驱动：未下载 (not_installed) / 下载中 (downloading) / 已安装 (installed)；
 * 3. 下载流程：下载图片 -> 写入沙盒目录 AppData/stickers/packs/<packId>/ -> 写入 SQLite -> 注入 StickerSemanticResolver；
 * 4. 空间可控：支持一键卸载/删除特定包或全部已下载扩展包，瞬间释放磁盘空间；
 * 5. 设计克制规范：文案与按钮坚决不使用任何装饰性 Emoji 符号。
 */

import * as FileSystem from 'expo-file-system/legacy';
import type { PixorySpace } from '../../database';
import { ensureAppDirectories, ensureLocalDirectory } from '../../services/fileStorageService';
import { customStickerRepository } from '../../database/repositories/customStickerRepository';
import { runWithDatabaseSpace } from '../../database/db';
import type { CustomStickerRecord } from './types';
import {
  acquireThumbBackfillLock,
  buildPackDirUri,
  buildPackFileUri,
  bumpPackEpoch,
  clearThumbBackfillFailuresForIds,
  downloadFileAtomically,
  generateStickerThumbnail,
  getPackEpoch,
  getSpaceCacheEpoch,
  isThumbBackfillFailed,
  markThumbBackfillFailed,
  releaseThumbBackfillLock,
  runWithThumbnailLock,
} from './stickerLocalCache';
import {
  registerRemoteStickerLocalUri,
  unregisterRemoteStickerLocalUrisBySource,
} from './stickerUriCache';
import {
  registerCustomStickers,
  unregisterPackStickers,
  type CoreEmotionBucket,
  type ResolvableStickerItem,
} from './StickerSemanticResolver';

const FLUENT_BASE = 'https://cdn.jsdelivr.net/gh/Tarikul-Islam-Anik/Animated-Fluent-Emojis@master/Emojis';
const DOWNLOAD_CONCURRENCY = 4;

export interface StickerPackItemDef {
  id: string;
  name: string;
  pathSegment: string;
  bucket: CoreEmotionBucket;
}

export interface StickerPackManifest {
  id: string;
  name: string;
  description: string;
  itemCount: number;
  estimatedSize: string;
  stickers: StickerPackItemDef[];
}

function makeFace(id: string, name: string, path: string, bucket: CoreEmotionBucket): StickerPackItemDef {
  return { id: `face_pro_${id}`, name, pathSegment: path, bucket };
}

function makePet(id: string, name: string, path: string, bucket: CoreEmotionBucket): StickerPackItemDef {
  return { id: `pet_pro_${id}`, name, pathSegment: path, bucket };
}

function makeProp(id: string, name: string, path: string, bucket: CoreEmotionBucket): StickerPackItemDef {
  return { id: `prop_pro_${id}`, name, pathSegment: path, bucket };
}

function makeGesture(id: string, name: string, path: string, bucket: CoreEmotionBucket): StickerPackItemDef {
  return { id: `gesture_pro_${id}`, name, pathSegment: path, bucket };
}

/**
 * 预置四大扩展表情包清单 (每包 30~35 款，小黄脸为主体，无任何 Emoji 符号修饰)
 */
export const PRESET_STICKER_PACKS: StickerPackManifest[] = [
  {
    id: 'pack_yellow_faces_pro',
    name: '经典小黄脸进阶包',
    description: '35 款高精度微表情小黄脸，涵盖生动丰富的社交互动神态',
    itemCount: 35,
    estimatedSize: '46.9 MB',
    stickers: [
      makeFace('melting', '疲惫融化', 'Smilies/Weary%20Face.png', 'sleepy'),
      makeFace('salute', '立正敬礼', 'Smilies/Saluting%20Face.png', 'thumbsup'),
      makeFace('peeking', '掩面偷看', 'Smilies/Face%20with%20Peeking%20Eye.png', 'look'),
      makeFace('shaking', '疯狂摇头', 'Smilies/Shaking%20Face.png', 'surprised'),
      makeFace('dotted', '透明隐形', 'Smilies/Dotted%20Line%20Face.png', 'thinking'),
      makeFace('holding_back', '强忍泪水', 'Smilies/Face%20Holding%20Back%20Tears.png', 'pleading'),
      makeFace('diagonal_mouth', '嘴角抽动', 'Smilies/Face%20with%20Diagonal%20Mouth.png', 'tsundere'),
      makeFace('hand_mouth', '偷笑憋笑', 'Smilies/Face%20with%20Hand%20Over%20Mouth.png', 'laugh'),
      makeFace('open_eyes_hand', '震惊捂嘴', 'Smilies/Face%20with%20Open%20Eyes%20and%20Hand%20Over%20Mouth.png', 'surprised'),
      makeFace('screaming', '尖叫惊恐', 'Smilies/Face%20Screaming%20in%20Fear.png', 'surprised'),
      makeFace('yawning', '困倦哈欠', 'Smilies/Yawning%20Face.png', 'sleepy'),
      makeFace('partying', '礼花狂欢', 'Smilies/Partying%20Face.png', 'fire'),
      makeFace('woozy', '微醺晕乎', 'Smilies/Woozy%20Face.png', 'blush'),
      makeFace('hot_face', '满头大汗', 'Smilies/Hot%20Face.png', 'fire'),
      makeFace('cold_face', '冻成冰块', 'Smilies/Cold%20Face.png', 'heartbreak'),
      makeFace('exploding_head', '头皮发麻', 'Smilies/Exploding%20Head.png', 'bomb'),
      makeFace('cowboy', '牛仔快乐', 'Smilies/Cowboy%20Hat%20Face.png', 'laugh'),
      makeFace('disguised', '墨镜伪装', 'Smilies/Disguised%20Face.png', 'look'),
      makeFace('nerd', '学霸眼镜', 'Smilies/Nerd%20Face.png', 'thinking'),
      makeFace('monocle', '单镜探究', 'Smilies/Face%20with%20Monocle.png', 'thinking'),
      makeFace('rolling_eyes', '白眼望天', 'Smilies/Face%20with%20Rolling%20Eyes.png', 'tsundere'),
      makeFace('raised_eyebrow', '挑眉质疑', 'Smilies/Face%20with%20Raised%20Eyebrow.png', 'thinking'),
      makeFace('expressionless', '生无可恋', 'Smilies/Expressionless%20Face.png', 'tsundere'),
      makeFace('neutral', '中立看戏', 'Smilies/Neutral%20Face.png', 'look'),
      makeFace('smirking', '嘴角歪笑', 'Smilies/Smirking%20Face.png', 'tsundere'),
      makeFace('grimacing', '尴尬咧嘴', 'Smilies/Grimacing%20Face.png', 'surprised'),
      makeFace('relieved', '释怀满足', 'Smilies/Relieved%20Face.png', 'blush'),
      makeFace('sleepy_drop', '瞌睡气泡', 'Smilies/Sleepy%20Face.png', 'sleepy'),
      makeFace('drooling', '嘴馋口水', 'Smilies/Drooling%20Face.png', 'laugh'),
      makeFace('nauseated', '难受反胃', 'Smilies/Nauseated%20Face.png', 'heartbreak'),
      makeFace('sneezing', '纸巾喷嚏', 'Smilies/Sneezing%20Face.png', 'pleading'),
      makeFace('clown', '小丑自嘲', 'Smilies/Clown%20Face.png', 'laugh'),
      makeFace('ghost', '幽灵飘飘', 'Smilies/Ghost.png', 'look'),
      makeFace('alien', '外星外脑', 'Smilies/Alien.png', 'thinking'),
      makeFace('robot', '呆萌机器', 'Smilies/Robot.png', 'thinking'),
    ],
  },
  {
    id: 'pack_pets',
    name: '萌宠生灵陪伴包',
    description: '30 款治愈系猫咪、修狗、仓鼠与生灵微动效',
    itemCount: 30,
    estimatedSize: '30.0 MB',
    stickers: [
      makePet('cat_smile', '微笑猫猫', 'Smilies/Grinning%20Cat%20with%20Smiling%20Eyes.png', 'laugh'),
      makePet('cat_kiss', '亲吻猫猫', 'Smilies/Kissing%20Cat.png', 'kiss'),
      makePet('cat_heart', '爱心猫猫', 'Smilies/Smiling%20Cat%20with%20Heart-Eyes.png', 'kiss'),
      makePet('cat_weary', '惊呆猫猫', 'Smilies/Weary%20Cat.png', 'surprised'),
      makePet('cat_crying', '哭哭猫猫', 'Smilies/Crying%20Cat.png', 'pleading'),
      makePet('dog_guide', '温顺金毛', 'Animals/Guide%20Dog.png', 'pat'),
      makePet('dog_poodle', '卷毛贵宾', 'Animals/Poodle.png', 'pat'),
      makePet('dog_service', '工作修狗', 'Animals/Service%20Dog.png', 'pat'),
      makePet('wolf', '月下白狼', 'Animals/Wolf.png', 'tsundere'),
      makePet('fox_tail', '大尾小狐', 'Animals/Fox.png', 'look'),
      makePet('raccoon', '干脆小浣', 'Animals/Raccoon.png', 'look'),
      makePet('lion', '霸气狮狮', 'Animals/Lion.png', 'fire'),
      makePet('tiger', '奶凶嗷呜', 'Animals/Tiger%20Face.png', 'bomb'),
      makePet('horse', '奔腾骏马', 'Animals/Horse%20Face.png', 'fire'),
      makePet('unicorn', '闪亮独角', 'Animals/Unicorn.png', 'fire'),
      makePet('zebra', '条纹斑马', 'Animals/Zebra.png', 'look'),
      makePet('deer', '林深见鹿', 'Animals/Deer.png', 'blush'),
      makePet('monkey_see', '非礼勿视', 'Smilies/See-No-Evil%20Monkey.png', 'blush'),
      makePet('monkey_hear', '非礼勿听', 'Smilies/Hear-No-Evil%20Monkey.png', 'look'),
      makePet('monkey_speak', '非礼勿言', 'Smilies/Speak-No-Evil%20Monkey.png', 'look'),
      makePet('pig_nose', '哼唧小猪', 'Animals/Pig%20Nose.png', 'laugh'),
      makePet('boar', '冲锋野猪', 'Animals/Boar.png', 'bomb'),
      makePet('mouse', '机灵灰鼠', 'Animals/Mouse%20Face.png', 'look'),
      makePet('hamster_eat', '狂吃仓鼠', 'Animals/Hamster.png', 'laugh'),
      makePet('hedgehog', '刺猬卷球', 'Animals/Hedgehog.png', 'pleading'),
      makePet('bat', '倒挂蝙蝠', 'Animals/Bat.png', 'goodnight'),
      makePet('seal', '拍肚海豹', 'Animals/Seal.png', 'thumbsup'),
      makePet('whale', '喷水鲸鱼', 'Animals/Spouting%20Whale.png', 'laugh'),
      makePet('dolphin', '跳跃海豚', 'Animals/Dolphin.png', 'fire'),
      makePet('octopus', '软萌章鱼', 'Animals/Octopus.png', 'hug'),
    ],
  },
  {
    id: 'pack_props',
    name: '烟火生活道具包',
    description: '30 款生活日常、饮品道具与趣味陪伴场景',
    itemCount: 30,
    estimatedSize: '4.6 MB',
    stickers: [
      makeProp('coffee', '现磨咖啡', 'Food/Hot%20Beverage.png', 'pat'),
      makeProp('tea_pot', '一壶清茶', 'Food/Teapot.png', 'pat'),
      makeProp('boba', '多加珍珠', 'Food/Bubble%20Tea.png', 'pat'),
      makeProp('ice_cream', '双球冰淇', 'Food/Ice%20Cream.png', 'blush'),
      makeProp('doughnut', '草莓甜甜', 'Food/Doughnut.png', 'blush'),
      makeProp('cookie', '酥脆曲奇', 'Food/Cookie.png', 'pat'),
      makeProp('croissant', '黄油可颂', 'Food/Croissant.png', 'pat'),
      makeProp('burger', '双层汉堡', 'Food/Hamburger.png', 'laugh'),
      makeProp('fries', '香脆薯条', 'Food/French%20Fries.png', 'laugh'),
      makeProp('ramen', '浓汤拉面', 'Food/Steaming%20Bowl.png', 'pat'),
      makeProp('sushi', '三文鱼腩', 'Food/Sushi.png', 'pat'),
      makeProp('dumpling', '皮薄水饺', 'Food/Dumpling.png', 'pat'),
      makeProp('fortune_cookie', '幸运饼干', 'Food/Fortune%20Cookie.png', 'fire'),
      makeProp('popcorn', '电影爆米', 'Food/Popcorn.png', 'look'),
      makeProp('fireworks', '璀璨烟花', 'Activities/Sparkler.png', 'fire'),
      makeProp('balloon', '升空汽球', 'Activities/Balloon.png', 'fire'),
      makeProp('party_popper', '礼炮齐鸣', 'Activities/Party%20Popper.png', 'fire'),
      makeProp('game_die', '运气摇骰', 'Activities/Game%20Die.png', 'thinking'),
      makeProp('joystick', '街机摇杆', 'Activities/Joystick.png', 'fire'),
      makeProp('guitar', '扫弦吉他', 'Objects/Guitar.png', 'fire'),
      makeProp('headphones', '降噪耳机', 'Objects/Headphone.png', 'goodnight'),
      makeProp('camera_flash', '闪光快门', 'Objects/Camera%20with%20Flash.png', 'look'),
      makeProp('hourglass', '沙漏倒计', 'Travel%20and%20places/Hourglass%20Done.png', 'thinking'),
      makeProp('light_bulb', '灵感灯泡', 'Objects/Light%20Bulb.png', 'thinking'),
      makeProp('magic_wand', '施法魔杖', 'Activities/Magic%20Wand.png', 'fire'),
      makeProp('bell', '叮咚提醒', 'Objects/Bell.png', 'look'),
      makeProp('mirror', '梳妆明镜', 'Objects/Mirror.png', 'blush'),
      makeProp('umbrella', '雨天撑伞', 'Travel%20and%20places/Umbrella%20with%20Rain%20Drops.png', 'pleading'),
      makeProp('crystal_ball', '神秘晶球', 'Activities/Crystal%20Ball.png', 'thinking'),
      makeProp('telescope', '深空望远', 'Objects/Telescope.png', 'look'),
    ],
  },
  {
    id: 'pack_gestures',
    name: '肢体互动手势包',
    description: '30 款隔空比心、点赞、鼓掌与手势肢体动作',
    itemCount: 30,
    estimatedSize: '14.4 MB',
    stickers: [
      makeGesture('point_up', '向上指指', 'Hand%20gestures/Backhand%20Index%20Pointing%20Up.png', 'thinking'),
      makeGesture('point_down', '向下瞧瞧', 'Hand%20gestures/Backhand%20Index%20Pointing%20Down.png', 'look'),
      makeGesture('point_left', '向左看看', 'Hand%20gestures/Backhand%20Index%20Pointing%20Left.png', 'look'),
      makeGesture('point_right', '向右看看', 'Hand%20gestures/Backhand%20Index%20Pointing%20Right.png', 'look'),
      makeGesture('index_up', '举手发言', 'Hand%20gestures/Index%20Pointing%20Up.png', 'thumbsup'),
      makeGesture('raised_back', '手背举起', 'Hand%20gestures/Raised%20Back%20of%20Hand.png', 'thumbsup'),
      makeGesture('vulcan', '瓦肯致敬', 'Hand%20gestures/Vulcan%20Salute.png', 'thumbsup'),
      makeGesture('pinched_fingers', '意式手势', 'Hand%20gestures/Pinched%20Fingers.png', 'tsundere'),
      makeGesture('call_me', '电话联系', 'Hand%20gestures/Call%20Me%20Hand.png', 'thumbsup'),
      makeGesture('ok_hand', '稳妥没准', 'Hand%20gestures/OK%20Hand.png', 'thumbsup'),
      makeGesture('crossed_fingers', '真诚许愿', 'Hand%20gestures/Crossed%20Fingers.png', 'pleading'),
      makeGesture('thumbs_down', '表示反对', 'Hand%20gestures/Thumbs%20Down.png', 'tsundere'),
      makeGesture('raised_fist', '加油给劲', 'Hand%20gestures/Raised%20Fist.png', 'fire'),
      makeGesture('left_fist', '出拳过招', 'Hand%20gestures/Left-Facing%20Fist.png', 'thumbsup'),
      makeGesture('right_fist', '正义铁拳', 'Hand%20gestures/Right-Facing%20Fist.png', 'thumbsup'),
      makeGesture('writing', '认真做笔记', 'Hand%20gestures/Writing%20Hand.png', 'thinking'),
      makeGesture('eyes', '两眼放光', 'Hand%20gestures/Eyes.png', 'look'),
      makeGesture('brain', '头脑风暴', 'Hand%20gestures/Brain.png', 'thinking'),
      makeGesture('bone', '啃啃骨头', 'Hand%20gestures/Bone.png', 'pat'),
      makeGesture('tooth', '洁白亮齿', 'Hand%20gestures/Tooth.png', 'laugh'),
      makeGesture('sparkles', '闪烁星芒', 'Activities/Sparkles.png', 'fire'),
      makeGesture('collision', '轰炸撞击', 'Smilies/Collision.png', 'bomb'),
      makeGesture('dizzy_star', '头晕金星', 'Smilies/Dizzy.png', 'surprised'),
      makeGesture('sweat_droplets', '狂飙冷汗', 'Smilies/Sweat%20Droplets.png', 'pleading'),
      makeGesture('dash', '脚底抹油', 'Smilies/Dashing%20Away.png', 'tsundere'),
      makeGesture('hole', '原地钻洞', 'Smilies/Hole.png', 'blush'),
      makeGesture('bomb_fuse', '点燃引线', 'Smilies/Bomb.png', 'bomb'),
      makeGesture('speech_balloon', '有话要说', 'Smilies/Speech%20Balloon.png', 'thinking'),
      makeGesture('thought_balloon', '浮想联翩', 'Smilies/Thought%20Balloon.png', 'thinking'),
      makeGesture('heart_decoration', '装饰爱心', 'Smilies/Heart%20Decoration.png', 'kiss'),
    ],
  },
];

export interface PackDownloadProgress {
  packId: string;
  total: number;
  completed: number;
  percent: number;
}

export interface PackDownloadResult {
  success: boolean;
  downloadedCount: number;
  failedCount: number;
}

/**
 * 预置扩展包表情 ID -> 远程 CDN URL 精确索引（用于本地缓存升级与内置去重）
 */
export const PRESET_STICKER_REMOTE_URI_MAP: ReadonlyMap<string, string> = new Map(
  PRESET_STICKER_PACKS.flatMap((pack) =>
    pack.stickers.map((item) => [item.id, `${FLUENT_BASE}/${item.pathSegment}`] as const)
  )
);

export function getPresetStickerRemoteUriById(stickerId: string): string | undefined {
  return PRESET_STICKER_REMOTE_URI_MAP.get(stickerId);
}

const BACKFILL_FLUSH_BATCH_SIZE = 8;
const inFlightPackDownloads = new Map<string, Promise<PackDownloadResult>>();

/**
 * 后台为旧版已下载但缺少独立静态缩略图的扩展包表情补全 96x96 WebP 缩略图
 * 具备失败退避、取消令牌、串行解码限流与增量落库/刷新能力
 */
export async function backfillPackThumbnails(
  space: PixorySpace,
  records: CustomStickerRecord[],
  onUpdated?: (updatedMap: Map<string, string>) => void
): Promise<number> {
  const presetPackIds = new Set(PRESET_STICKER_PACKS.map((p) => p.id));
  const pending = records.filter(
    (r) =>
      r.packId &&
      presetPackIds.has(r.packId) &&
      (!r.previewUri || r.previewUri === r.uri) &&
      r.uri.startsWith('file://') &&
      !isThumbBackfillFailed(space, r.id)
  );
  if (pending.length === 0) return 0;

  const lockKey = `backfill:${space}`;
  if (!acquireThumbBackfillLock(lockKey)) return 0;

  const startSpaceEpoch = getSpaceCacheEpoch(space);
  const startPackEpochs = new Map<string, number>();
  for (const r of pending) {
    if (r.packId && !startPackEpochs.has(r.packId)) {
      startPackEpochs.set(r.packId, getPackEpoch(space, r.packId));
    }
  }

  let totalUpdated = 0;
  let batchMap = new Map<string, string>();
  const flushBatch = async () => {
    if (batchMap.size === 0) return;
    if (getSpaceCacheEpoch(space) !== startSpaceEpoch) {
      batchMap.clear();
      return;
    }
    const toFlush = batchMap;
    batchMap = new Map<string, string>();
    const now = Date.now();
    await runWithDatabaseSpace(space, async (db) => {
      for (const [id, previewUri] of toFlush.entries()) {
        await customStickerRepository.updateCustomStickerPreviewUri(db, id, previewUri, now);
      }
    });
    totalUpdated += toFlush.size;
    onUpdated?.(toFlush);
  };

  try {
    await ensureAppDirectories(space);
    for (const record of pending) {
      if (!record.packId) continue;
      if (getSpaceCacheEpoch(space) !== startSpaceEpoch) break;
      if (getPackEpoch(space, record.packId) !== startPackEpochs.get(record.packId)) continue;

      const thumbUri = buildPackFileUri(space, record.packId, `${record.id}_thumb.webp`);
      const generated = await runWithThumbnailLock(() =>
        generateStickerThumbnail(record.uri, thumbUri)
      );

      if (getSpaceCacheEpoch(space) !== startSpaceEpoch) break;
      if (getPackEpoch(space, record.packId) !== startPackEpochs.get(record.packId)) {
        if (generated && generated !== record.uri) {
          await FileSystem.deleteAsync(generated, { idempotent: true }).catch(() => {});
        }
        continue;
      }

      if (generated && generated !== record.uri) {
        batchMap.set(record.id, generated);
        if (batchMap.size >= BACKFILL_FLUSH_BATCH_SIZE) {
          await flushBatch();
        }
      } else {
        markThumbBackfillFailed(space, record.id);
      }
    }

    await flushBatch();
  } catch {
    // 后台补全失败不影响主流程
  } finally {
    releaseThumbBackfillLock(lockKey);
  }
  return totalUpdated;
}

export const StickerPackDownloadService = {
  /**
   * 检查指定空间已下载安装的扩展包 ID 集合
   */
  async getInstalledPackIds(space: PixorySpace = 'normal'): Promise<string[]> {
    return runWithDatabaseSpace(space, async (db) => {
      const packs = await customStickerRepository.listStickerPacks(db, space);
      return packs.map((p) => p.id);
    });
  },

  /**
   * 获取指定空间各已安装扩展包的真实落盘数量（用于识别缺图并支持一键补全）
   */
  async getInstalledPackCounts(space: PixorySpace = 'normal'): Promise<Record<string, number>> {
    return runWithDatabaseSpace(space, async (db) => {
      return customStickerRepository.getPackStickerCounts(db, space);
    });
  },

  /**
   * 按需下载特定扩展表情包（单飞防重 + 取消保护 + 有界并发下载 + 串行缩略图生成）
   */
  async downloadPack(
    packId: string,
    space: PixorySpace = 'normal',
    onProgress?: (progress: PackDownloadProgress) => void
  ): Promise<PackDownloadResult> {
    const manifest = PRESET_STICKER_PACKS.find((p) => p.id === packId);
    if (!manifest) {
      throw new Error(`未找到 ID 为 ${packId} 的扩展包定义`);
    }

    const flightKey = `${space}:${packId}`;
    const existingFlight = inFlightPackDownloads.get(flightKey);
    if (existingFlight) {
      return existingFlight;
    }

    const runDownload = async (): Promise<PackDownloadResult> => {
      const startSpaceEpoch = getSpaceCacheEpoch(space);
      const startPackEpoch = getPackEpoch(space, packId);
      const isCancelled = () =>
        getSpaceCacheEpoch(space) !== startSpaceEpoch ||
        getPackEpoch(space, packId) !== startPackEpoch;

      clearThumbBackfillFailuresForIds(
        space,
        manifest.stickers.map((s) => s.id)
      );

      await ensureAppDirectories(space);
      if (isCancelled()) {
        return { success: false, downloadedCount: 0, failedCount: 0 };
      }

      const targetDir = buildPackDirUri(space, packId);
      await ensureLocalDirectory(targetDir);

      const total = manifest.stickers.length;
      let completed = 0;
      let failedCount = 0;
      const downloadedByIndex: Array<{
        id: string;
        space: PixorySpace;
        packId: string;
        name: string;
        uri: string;
        previewUri: string;
        remoteUri: string;
        emotionBucket: CoreEmotionBucket;
        index: number;
      } | null> = new Array(total).fill(null);

      let nextIndex = 0;
      const worker = async () => {
        while (true) {
          if (isCancelled()) break;
          const currentIndex = nextIndex;
          nextIndex += 1;
          if (currentIndex >= total) break;

          const item = manifest.stickers[currentIndex];
          const remoteUri = `${FLUENT_BASE}/${item.pathSegment}`;
          const localFileUri = buildPackFileUri(space, packId, `${item.id}.png`);
          const localThumbUri = buildPackFileUri(space, packId, `${item.id}_thumb.webp`);

          try {
            const fileStat = await FileSystem.getInfoAsync(localFileUri);
            let fileReady = fileStat.exists && (fileStat.size ?? 0) > 100;

            if (!fileReady) {
              fileReady = await downloadFileAtomically(remoteUri, localFileUri);
            }

            if (isCancelled()) {
              break;
            }

            if (fileReady) {
              const previewUri = await runWithThumbnailLock(() =>
                generateStickerThumbnail(localFileUri, localThumbUri)
              );
              if (isCancelled()) break;
              downloadedByIndex[currentIndex] = {
                id: item.id,
                space,
                packId,
                name: item.name,
                uri: localFileUri,
                previewUri,
                remoteUri,
                emotionBucket: item.bucket,
                index: currentIndex,
              };
            } else {
              failedCount += 1;
            }
          } catch {
            failedCount += 1;
          }

          completed += 1;
          if (!isCancelled()) {
            onProgress?.({
              packId,
              total,
              completed,
              percent: Math.floor((completed / total) * 100),
            });
          }
        }
      };

      const workerCount = Math.min(DOWNLOAD_CONCURRENCY, total);
      await Promise.all(Array.from({ length: workerCount }, () => worker()));

      if (isCancelled()) {
        return { success: false, downloadedCount: 0, failedCount: 0 };
      }

      const downloadedRecords = downloadedByIndex.filter(
        (entry): entry is NonNullable<typeof entry> => entry !== null
      );

      if (downloadedRecords.length === 0) {
        throw new Error('下载失败，请检查网络连接后重试');
      }

      // 写入数据库
      await runWithDatabaseSpace(space, async (db) => {
        if (isCancelled()) return;
        const now = Date.now();
        await customStickerRepository.insertStickerPack(db, {
          id: packId,
          space,
          name: manifest.name,
          coverUri: downloadedRecords[0]?.previewUri || downloadedRecords[0]?.uri || null,
          description: manifest.description,
          createdAt: now,
          updatedAt: now,
        });

        const stickersToInsert = downloadedRecords.map((r) => ({
          id: r.id,
          space: r.space,
          packId: r.packId,
          name: r.name,
          uri: r.uri,
          previewUri: r.previewUri,
          emotionBucket: r.emotionBucket,
          keywords: [r.name],
          width: 140,
          height: 140,
          sortOrder: r.index,
          createdAt: now,
          updatedAt: now,
        }));

        await customStickerRepository.batchInsertCustomStickers(db, stickersToInsert);
      });

      if (isCancelled()) {
        return { success: false, downloadedCount: 0, failedCount: 0 };
      }

      // 注册远程 URL -> 本地文件映射，供重叠内置表情与气泡直接走本地文件
      for (const r of downloadedRecords) {
        registerRemoteStickerLocalUri(space, r.remoteUri, r.uri, packId);
      }

      // 动态水合注入 StickerSemanticResolver（严格按 space 隔离）
      const resolvables: ResolvableStickerItem[] = downloadedRecords.map((r) => ({
        id: r.id,
        name: r.name,
        animatedUri: r.uri,
        previewUri: r.previewUri,
        packId: r.packId,
        width: 140,
        height: 140,
        bucket: r.emotionBucket,
        weight: 1.5,
      }));
      registerCustomStickers(resolvables, space);

      return {
        success: true,
        downloadedCount: downloadedRecords.length,
        failedCount,
      };
    };

    const promise = runDownload().finally(() => {
      inFlightPackDownloads.delete(flightKey);
    });
    inFlightPackDownloads.set(flightKey, promise);
    return promise;
  },

  /**
   * 卸载/删除指定扩展包，先递增取消版本号再清理磁盘、数据库与内存索引
   */
  async removePack(packId: string, space: PixorySpace = 'normal'): Promise<boolean> {
    bumpPackEpoch(space, packId);

    const manifest = PRESET_STICKER_PACKS.find((p) => p.id === packId);
    if (manifest) {
      clearThumbBackfillFailuresForIds(
        space,
        manifest.stickers.map((s) => s.id)
      );
    }

    const targetDir = buildPackDirUri(space, packId);

    try {
      const dirInfo = await FileSystem.getInfoAsync(targetDir);
      if (dirInfo.exists) {
        await FileSystem.deleteAsync(targetDir, { idempotent: true });
      }
    } catch {}

    // 清理数据库记录（通过领域仓储事务级联删除）
    await runWithDatabaseSpace(space, async (db) => {
      await customStickerRepository.deleteStickerPack(db, packId);
    });

    // 从 AI 语义引擎与本地 URI 映射注销已删除包的表情
    unregisterPackStickers(packId, space);
    unregisterRemoteStickerLocalUrisBySource(space, packId);

    return true;
  },
};
