export type Exercise = {
  id: string;
  user_id: string;
  name: string;
  muscle_group: string | null;
  /**
   * 記録のしかた("weight" / "assist" / "reps" / "time" / "cardio")。
   * 未設定(列がまだ無い環境を含む)は "weight" として扱う。
   * 値の意味と扱いは lib/measurement.ts にまとめている。
   */
  measurement: string | null;
  created_at: string;
};

/**
 * ワークアウト記録(種目 1 つ分)。
 *
 * Phase 4 から実際の中身は子テーブル workout_sets(セットごとの重量・回数)が持つ。
 * weight_kg / reps / sets は Phase 3 までの旧カラムで、
 * 互換のためにセット内容から自動集計された値(最大重量・最大回数・セット数)が入る。
 * 画面表示には使わないこと。
 */
export type WorkoutLog = {
  id: string;
  user_id: string;
  workout_date: string; // YYYY-MM-DD
  exercise_id: string;
  /** @deprecated 旧カラム(セットの最大重量が自動で入る)。表示には workout_sets を使う */
  weight_kg: number;
  /** @deprecated 旧カラム(セットの最大回数が自動で入る)。表示には workout_sets を使う */
  reps: number;
  /** @deprecated 旧カラム(セット数が自動で入る)。表示には workout_sets を使う */
  sets: number;
  memo: string | null;
  sort_order: number;
  /**
   * true = ルーティンを展開しただけで、まだ実際にやっていない記録。
   *
   * 展開したときの中身は「前回の記録」か「ルーティンの目標値」なので、
   * 実際に記録した内容と見た目が同じになってしまう。
   * それを画面で区別するための印。数値を保存するか
   * 「この内容で実施」を押した時点で false になる。
   */
  is_planned: boolean;
  /**
   * この記録がどのルーティンを展開して作られたか(任意)。
   * 手で 1 種目ずつ追加した記録は null。
   * カレンダーで「この日は何の日だったか」を出すのに使う。
   */
  routine_id: string | null;
  created_at: string;
};

/** セットごとの記録(1セット目 80kg×10回、2セット目 80kg×8回 …) */
export type WorkoutSet = {
  id: string;
  workout_log_id: string;
  set_number: number;
  /**
   * 重量(kg)。
   * 記録のしかたが "assist" の種目では「補助の重さ」を入れる
   * (アシストマシンで軽くしてもらった分。軽いほど強い)。
   */
  weight_kg: number;
  reps: number;
  /** 時間(秒)。"time" / "cardio" の種目で使う */
  duration_sec: number | null;
  /** 距離(m)。"cardio" の種目で使う */
  distance_m: number | null;
  created_at: string;
};

/** exercises と workout_sets を JOIN した表示用の型 */
export type WorkoutLogWithExercise = WorkoutLog & {
  exercises: Pick<
    Exercise,
    "id" | "name" | "muscle_group" | "measurement"
  > | null;
  workout_sets: WorkoutSet[];
};

/** 入力中のセット(保存前は文字列で持つ) */
export type SetInput = {
  /** 既存セットなら DB の id、追加したセットは null */
  id: string | null;
  weight_kg: string;
  reps: string;
  /** 時間。入力は「分」、保存は「秒」(lib/measurement.ts で変換する) */
  duration_min: string;
  /** 距離。入力は「km」、保存は「m」 */
  distance_km: string;
};

export type Routine = {
  id: string;
  user_id: string;
  name: string;
  created_at: string;
};

export type RoutineItem = {
  id: string;
  routine_id: string;
  exercise_id: string;
  default_weight_kg: number | null;
  default_reps: number;
  default_sets: number;
  /** 時間・有酸素の種目の目標時間(秒)。それ以外では 0 */
  default_duration_sec?: number | null;
  /** 有酸素の種目の目標距離(m)。それ以外では 0 */
  default_distance_m?: number | null;
  sort_order: number;
};

export type RoutineItemWithExercise = RoutineItem & {
  exercises: Pick<
    Exercise,
    "id" | "name" | "muscle_group" | "measurement"
  > | null;
};

export type RoutineWithItems = Routine & {
  routine_items: RoutineItemWithExercise[];
};

// ------------------------------------------------------------
// Phase 2: 食事管理と PFC 計算
// ------------------------------------------------------------

export type MealType = "breakfast" | "lunch" | "dinner" | "snack";

/** 食品マスタ(PFC・カロリーはすべて 100g あたり) */
export type FoodItem = {
  id: string;
  user_id: string | null; // null = 全ユーザー共通マスタ
  name: string;
  protein_g: number;
  fat_g: number;
  carbs_g: number;
  calories: number;
  created_at: string;
};

/** 食事記録(PFC・カロリーは「そのグラム数での値」を保存) */
export type MealLog = {
  id: string;
  user_id: string;
  meal_date: string; // YYYY-MM-DD
  meal_type: MealType;
  food_item_id: string | null;
  /** マイ商品から記録した場合の参照(Phase 9 で追加。それ以外は null) */
  my_product_id: string | null;
  food_name: string;
  amount_g: number | null;
  protein_g: number;
  fat_g: number;
  carbs_g: number;
  calories: number;
  photo_path: string | null;
  created_at: string;
};

/** Gemini(写真解析・外食検索)が返す 1 品目分の推定値 */
export type EstimatedFoodItem = {
  food_name: string;
  amount_g: number | null;
  protein_g: number;
  fat_g: number;
  carbs_g: number;
  calories: number;
};

// ------------------------------------------------------------
// Phase 3: 体重・InBody データの記録と目標サポート
// ------------------------------------------------------------

/**
 * からだの記録(1 日 1 件)。
 *
 * Phase 4 で weight_logs と inbody_logs を body_logs に統合した。
 * 体重が主役(アプリ上は必須入力)で、InBody の各項目はすべて任意。
 * weight_kg が null になり得るのは、体重の入っていない旧 InBody 記録を
 * 取りこぼさずに移行したレコードだけ。
 */
export type BodyLog = {
  id: string;
  user_id: string;
  log_date: string; // YYYY-MM-DD
  weight_kg: number | null;
  body_fat_percent: number | null;
  skeletal_muscle_kg: number | null;
  body_fat_mass_kg: number | null;
  bmr_kcal: number | null;
  body_water_l: number | null;
  memo: string | null;
  created_at: string;
  updated_at: string;
};

/** 目標のモード */
export type GoalMode = "bulk" | "cut" | "maintain";

/** 目標設定(1 ユーザー 1 件) */
export type BodyGoal = {
  id: string;
  user_id: string;
  mode: GoalMode;
  target_weight_kg: number | null;
  target_body_fat_percent: number | null;
  target_date: string | null; // YYYY-MM-DD
  memo: string | null;
  created_at: string;
  updated_at: string;
};

/** 推移グラフ 1 点分(値が無い日は null にして線を途切れさせる) */
export type BodyTrendPoint = {
  date: string; // YYYY-MM-DD
  weight_kg: number | null;
  body_fat_percent: number | null;
  skeletal_muscle_kg: number | null;
};

/** 目標サポート分析に渡す、集計済みの数値データ */
export type GoalAnalysisInput = {
  goal: {
    mode: GoalMode;
    target_weight_kg: number | null;
    target_body_fat_percent: number | null;
    target_date: string | null;
  };
  /** 直近の体重(日付昇順) */
  weights: { date: string; weight_kg: number }[];
  /** 直近の体脂肪率(日付昇順・記録がある日のみ) */
  bodyFats: { date: string; body_fat_percent: number }[];
  /** 直近の基礎代謝量(kcal / InBody 由来・最新値) */
  bmrKcal: number | null;
  /** 直近の食事記録の日別集計(記録がある日のみ) */
  dailyNutrition: {
    date: string;
    calories: number;
    protein_g: number;
    fat_g: number;
    carbs_g: number;
  }[];
  /** 直近 28 日でトレーニングした日数 */
  workoutDaysLast28: number;
};

// ------------------------------------------------------------
// Phase 5: 1 日のサマリー(カレンダーの日別詳細・共有画像で共通に使う)
// ------------------------------------------------------------

/** 部位ごとにまとめたトレーニング記録 */
export type MuscleGroupSection = {
  group: string;
  items: WorkoutLogWithExercise[];
};

/** 食事の日別合計 */
export type NutritionTotals = {
  calories: number;
  protein_g: number;
  fat_g: number;
  carbs_g: number;
};

/**
 * 共有画像で「前回と比べて伸びたか」を出すための、その種目の前回の記録。
 *
 * lib/workoutStats.ts の PreviousRecord と同じ形。
 * 型の参照が循環しないよう、ここでは形だけを書いている。
 */
export type PreviousSets = {
  date: string; // YYYY-MM-DD
  sets: { weight_kg: number | string; reps: number | string }[];
};

/**
 * 共有画像 1 枚分のデータ。
 * 「その日に記録がある項目だけを載せる」ため、無い項目は空配列 / null にする。
 */
export type DaySummary = {
  date: string; // YYYY-MM-DD
  sections: MuscleGroupSection[];
  meals: MealLog[];
  nutrition: NutritionTotals;
  body: BodyLog | null;
  /**
   * 種目 ID → その種目の前回の記録(この日より前)。
   * 前回の記録が無い種目は入らない(= 前回比を出さない)。
   */
  previous: Map<string, PreviousSets>;
};

// ------------------------------------------------------------
// Phase 9: マイ商品(成分表示から登録する自分専用の商品)
// ------------------------------------------------------------

/** 栄養成分の基準量 */
export type MyProductBasis = "per_100g" | "per_serving" | "per_piece";

/**
 * マイ商品(ユーザー個人の商品マスタ)。
 *
 * protein_g / fat_g / carbs_g / calories は「basis で示した基準量あたり」の値。
 * 100g あたりに直したいときは lib/myProducts.ts の per100() を使うこと。
 */
export type MyProduct = {
  id: string;
  user_id: string;
  name: string;
  maker: string | null;
  basis: MyProductBasis;
  /** 1食 / 1個 が何 g か(任意) */
  serving_g: number | null;
  protein_g: number;
  fat_g: number;
  carbs_g: number;
  calories: number;
  memo: string | null;
  is_favorite: boolean;
  use_count: number;
  last_used_at: string | null;
  photo_path: string | null;
  created_at: string;
  updated_at: string;
};

/** 栄養成分表示の写真から Gemini が読み取った内容(そのまま登録フォームに流し込む) */
export type NutritionLabelReading = {
  name: string | null;
  maker: string | null;
  basis: MyProductBasis;
  /** ラベルに書かれていた基準量の文言(例: 「1食(40g)あたり」) */
  basis_text: string | null;
  serving_g: number | null;
  protein_g: number;
  fat_g: number;
  carbs_g: number;
  calories: number;
  /** 読み取り時の補足(例: 炭水化物は糖質+食物繊維から算出) */
  note: string | null;
};

/**
 * 外から食事を追加するための連携トークン。
 *
 * トークン本体はここには入らない(DB にはハッシュだけを保存している)。
 * 発行直後に 1 回だけ画面に出して、あとは本人の手元にしか残らない。
 */
export type ApiToken = {
  id: string;
  name: string;
  created_at: string;
  /** 最後に使われた時刻。まだ使われていなければ null */
  last_used_at: string | null;
};

/**
 * 1 日あたりのカロリー・PFC の目標(1 ユーザーにつき 1 件)。
 * すべて任意で、決めた項目だけが画面に出る。
 */
export type NutritionGoalRow = {
  id: string;
  target_calories: number | null;
  target_protein_g: number | null;
  target_fat_g: number | null;
  target_carbs_g: number | null;
  /** 目標の決め方や避けたい食べもののメモ */
  memo: string | null;
  created_at: string;
  updated_at: string;
};
