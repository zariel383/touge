import { icon } from './icons';

export interface GlossaryEntry {
  title: string;
  short: string;
  detail: string;
  unit?: string;
}

export const GLOSSARY: Record<string, GlossaryEntry> = {
  r_eff: {
    title: '有効旋回半径 R_eff',
    unit: 'm',
    short: '車線幅を活かしたアウト・イン・アウト走行時の実効半径。',
    detail:
      '14m弧長窓から算出した代表半径 R_rep に対し、車線内の横移動余地から接線円弧ジオメトリで算出する実効半径です（最大+25m上限）。右上の EFF/CTR ボタンで代表半径 R_rep 基準と切り替えられます。',
  },
  r_rep: {
    title: '代表旋回半径 R_rep',
    unit: 'm',
    short: '14m弧長ウィンドウの平均曲率から求めた計算用の代表半径。',
    detail:
      '単一点の測地ノイズによる極端な小R過小評価を抑えつつ、複合コーナーでは最もキツい14m区間の曲率を拾うため R_min <= R_rep <= R_avg に収まるよう補正しています。右上の EFF/CTR ボタンが CTR のときに表示されます。',
  },
  r_avg: {
    title: '平均旋回半径 R_avg',
    unit: 'm',
    short: 'コーナー全体の弧長と総旋回角から求めた平均曲率半径。',
    detail:
      '弧長 arcSpanM ÷ 総旋回角（ラジアン）で算出します。一定Rコーナーでは R_rep・R_min に近づき、複合コーナーでは最もキツい区間より大きめに出ます。',
  },
  r_min: {
    title: '最小曲率半径 R_min',
    unit: 'm',
    short: '道路ポリライン局所で観測された最小の曲率半径。',
    detail:
      '3点外接円法（Menger曲率）で得た最小値です。ノード間隔の不均一さや地図上のわずかな折れで過小に出やすいため、速度計算には R_rep を使用し、危険箇所の目印として R_min を併記しています。',
  },
  meter_error: {
    title: '速度計誤差（GPS真値 vs メーター）',
    unit: '%',
    short: '実測GPS速度と車載スピードメーター表示値のズレ。',
    detail:
      '道路運送車両の保安基準により、車載メーターは実速度より低く表示しない設計になっています。機械式メーターや小排気量車では一般に実速度（GPS真値）より +5〜12% 高めに表示されるため、v_ref と見比べる際の目安にしてください。',
  },
  r_ctr: {
    title: '中心線半径 R_ctr',
    unit: 'm',
    short: '地図上の道路中心線そのものから算出した最小曲率半径。',
    detail:
      '3点外接円法（Menger曲率）で道路ポリラインから直接求めた半径です。数値が小さいほどタイトなカーブ（<30m はヘアピン級）を意味します。',
  },
  v_ref: {
    title: '推奨通過速度 v_ref',
    unit: 'km/h',
    short: '物理限界に安全係数を掛け、見通し停止上限も反映した目安速度。',
    detail:
      'min(v_lim × 安全係数, v_sight) で算出されます。公道では法定速度・対向車・路面汚れを必ず優先して判断してください。',
  },
  v_lim: {
    title: '物理限界速度 v_lim',
    unit: 'km/h',
    short: '摩擦限界とバンク角限界のうち、先に破綻する側の理論上限速度。',
    detail:
      'タイヤ横グリップ（v_mu）と車体接地・エッジ限界（v_bank）の小さい方です。安全マージンゼロの値なので実走行で狙う速度ではありません。',
  },
  v_sight: {
    title: '見通し停止限界速度 v_sight',
    unit: 'km/h',
    short: '障害物を視認してから反応時間＋制動距離で見通し内に止まれる上限。',
    detail:
      '下り勾配や路面μ低下、ストッピー上限によって低下します。物理限界より低い場合、ブラインドコーナーの見通し律速（SIGHT）として警告されます。',
  },
  d_brk: {
    title: '減速開始目安距離 d_brk',
    unit: 'm',
    short: '進入速度から推奨通過速度 v_ref まで減速し終えるための手前距離。',
    detail:
      '最大制動力の 75% を基準にした安全寄りの目安です。進入速度が v_ref 以下の場合は 0m と表示されます。',
  },
  bottleneck_friction: {
    title: 'FRICTION（摩擦限界律速）',
    short: 'バンク角より先にタイヤの横グリップが限界へ到達する状態。',
    detail:
      '濡れ路面・砂浮き・バイアスタイヤ・急勾配・逆バンクが重なると、車体が接地する前にスリップアウトしやすい領域に入ります。',
  },
  bottleneck_bank: {
    title: 'BANK（バンク角限界律速）',
    short: 'グリップ余力はあるがステップ・マフラー・タイヤ端が先に限界へ達する状態。',
    detail:
      'ハングオフで重心を内側へ移す、またはリアタイヤ幅の選択・車高条件を見直すと必要バンク角が変化します。',
  },
  bottleneck_sight: {
    title: 'SIGHT（見通し距離律速）',
    short: '車体性能ではなく視界距離が速度の上限になっている状態。',
    detail:
      'ガードレール・法面・樹木などで先が見えないブラインドコーナーでは、この速度以下でないと対向車や落下物に対応できません。',
  },
  sight_telemetry: {
    title: '現地路面・視界テレメトリ',
    short: '現地で確認した路面条件・勾配・見通し距離を個別補正する入力群。',
    detail:
      '地図から自動取得した値は平均・推定値です。ここでカント（逆バンク）、実際の勾配、濡れや砂、見通し距離を入力すると選択中のコーナーへ即反映されます。',
  },
  cant_deg: {
    title: 'カント / バンク角 (beta)',
    unit: '°',
    short: '道路の横断勾配。＋が順バンク、−が逆バンク。',
    detail:
      'コーナー内側が低い順バンク（＋）は旋回を助け、外側へ下がる逆バンク（−）は垂直荷重の低下と対路面バンク角増大を同時に招くため危険度が跳ね上がります。',
  },
  grade_pct: {
    title: '縦断勾配 (gamma)',
    unit: '%',
    short: '進行方向に対する坂の傾き。＋が上り、−が下り。',
    detail:
      '10% は 100m 進んで 10m 上がる傾きです。下りは制動負荷とフロント過荷重で旋回余裕が減り、上りは加速トラクションが効く一方フロントが抜けやすくなります。',
  },
  dem: {
    title: 'DEM（数値標高モデル）',
    short: '国土地理院の標高タイルから自動取得した地形の高さデータ。',
    detail:
      'DEM5A（5mメッシュ）→ DEM5B → DEM10B の順で取得し、コーナー進入から脱出までの実弧長（arcSpanM）で割って自動勾配を算出しています。',
  },
  mu: {
    title: '路面摩擦係数 μ',
    short: 'タイヤと路面のグリップ上限を表す無次元係数。',
    detail:
      '目安：乾燥良路 0.95 / 乾燥標準 0.88 / 峠・バイアス 0.78 / 荒れ・砂 0.65 / ウェット 0.55。スライダー下のプリセットで素早く切替可能で、総重量による荷重感度補正も内部で反映します。',
  },
  sight_distance: {
    title: '見通し距離',
    unit: 'm',
    short: '現在位置から路面上の停止物・対向車を視認できる前方距離。',
    detail:
      'タイトな山間部や夜間は 20〜35m 程度まで縮みます。この値を短くすると停止可能速度 v_sight が下がり、安全側の速度目安に更新されます。',
  },
  lane_width: {
    title: '車線幅',
    unit: 'm',
    short: '片側1車線（または自車走行可能幅）の横幅。',
    detail:
      '車体幅と白線マージン 0.8m を除いた余地をアウト・イン・アウト補正（R_eff）に使用します。センターライン無し狭路では 2.0〜2.4m 程度へ下げてください。',
  },
  safety_factor: {
    title: '安全係数',
    unit: '%',
    short: '物理限界速度 v_lim に掛ける余裕率。',
    detail:
      '例えば 75% なら限界速度の 3/4 を目標目安とします。初見の峠や荒れた路面では 60〜70% 以下を推奨します。',
  },
  out_in_out: {
    title: 'アウト・イン・アウト有効R補正',
    short: '車線内のライン取りで旋回半径を緩くする補正。',
    detail:
      'オンにすると R_eff（車線幅利用）で速度計算し、オフにすると道路中心線 R_ctr のまま保守的に計算します。',
  },
  height_cm: {
    title: '身長',
    unit: 'cm',
    short: 'ライダーの身長。乗車時の上半身重心高に影響します。',
    detail:
      '身長が高いほど合成重心高 h_CG がわずかに上がり、急制動時のストッピー上限や切り返し・バンク時のモーメントへ影響します。',
  },
  weight_kg: {
    title: '体重',
    unit: 'kg',
    short: 'ライダー本人の体重（装備重量を除く）。',
    detail:
      '車重に対する質量比が大きくなるほど、ハングオフ腰移動による実効重心移動角 Δθ が大きくなります。',
  },
  gear_weight: {
    title: '装備重量',
    unit: 'kg',
    short: 'ヘルメット・革ツナギ・ブーツ・プロテクター等の合計重量。',
    detail:
      '一般的なフル装備で 6〜10kg 程度。体重に加算して総質量 M と重心比を算出します。',
  },
  posture: {
    title: '乗車姿勢',
    short: '上半身の前傾度合い（Upright / Sport / Tuck）。',
    detail:
      'アップライト（上体起こし）→ スポーツ前傾 → 伏せ（タックイン）の順にライダー重心高が低くなり、ストッピー耐性や旋回安定性が変化します。',
  },
  hang_off: {
    title: 'ハングオフ腰移動',
    unit: 'cm',
    short: 'シート中心からコーナー内側へ腰をずらす距離。',
    detail:
      '0cm はリーンウィズ、15cm 前後は公道スポーツの標準目安、25cm 超はサーキット級の深ハングオフです。質量比 × 腰移動量から実効角 Δθ を算出します。',
  },
  total_mass: {
    title: '総質量 M',
    unit: 'kg',
    short: '車重＋ライダー体重＋装備重量の合計。',
    detail:
      'タイヤの荷重感度（μ_eff）や質量比計算の分母に使用されます。',
  },
  combined_cg: {
    title: '合成重心高 h_CG',
    unit: 'm',
    short: 'バイク単体とライダーを合わせた路面からの重心高さ。',
    detail:
      '低いほど急制動で後輪が浮きにくく（ストッピー限界が上昇）、高いほど同じ横Gでも車体を小さく傾ける傾向がありますが外乱に敏感になります。',
  },
  hang_off_eff: {
    title: '実効Δθ（ハングオフ効果）',
    unit: '°',
    short: '腰移動によって車体バンク角を節約できる実効角度。',
    detail:
      '同じ旋回速度でもこの角度だけ車体を起こして走れるため、接地マージンとタイヤの接地余裕が広がります。',
  },
  stoppie_limit: {
    title: 'ストッピー上限',
    unit: 'm/s²',
    short: '急ブレーキ時に後輪が浮き始める前の理論最大減速度。',
    detail:
      '重心高 h_CG が高い・ホイールベースが短い・下り勾配が強いほど上限が下がり、タイヤμが残っていてもそれ以上強く減速できなくなります。',
  },
  braking_assumptions: {
    title: '制動前提（詳細スペック）',
    short: '車体寸法・接地限界・進入速度・反応時間など速度/制動計算の前提条件。',
    detail:
      'ボタンを押すと車重・車両重心高・ホイールベース・リアタイヤ幅・バンク限界角・進入速度・反応時間・見通し制限のオン/オフを開閉して調整できます。',
  },
  bike_weight: {
    title: '車重',
    unit: 'kg',
    short: 'ガソリン・オイル等を含む車両の装備重量。',
    detail:
      'ライダー体重との質量比を決め、ハングオフの効き幅や荷重感度補正に影響します。',
  },
  bike_cg_height: {
    title: '車両重心高',
    unit: 'm',
    short: 'ライダーを除いたバイク単体の重心高さ（路面基準）。',
    detail:
      '一般にスーパースポーツで 0.52〜0.56m、ネイキッドで 0.54〜0.58m 程度。低いほどブレーキング時の前転（ストッピー）に強くなります。',
  },
  seat_height: {
    title: 'シート高',
    unit: 'm',
    short: '路面からシート座面までの高さ。',
    detail:
      'ライダー重心高の基準面として使用します。高いオフロード車やSSほど合成重心高も上がります。',
  },
  wheelbase: {
    title: 'ホイールベース',
    unit: 'm',
    short: '前輪車軸から後輪車軸までの距離。',
    detail:
      '長いほど直進安定性と急制動時のストッピー耐性が高く、短いほど旋回応答が軽快になります。',
  },
  front_weight_ratio: {
    title: '前軸荷重比',
    unit: '%',
    short: '静止時にフロントタイヤへ掛かる重量の割合。',
    detail:
      '前軸荷重が大きいほど重心位置が前寄りになり、急制動時のストッピー余裕がわずかに減少します。',
  },
  rear_tire_width: {
    title: 'リアタイヤ幅',
    unit: 'mm',
    short: '後輪タイヤの断面幅（例：MC16=140mm、現代SS=190mm）。',
    detail:
      '太いタイヤほど旋回時に接地点が内側へ移動するため、同じ重心角でも車体を余計に傾ける必要があります（TIRE PEN として表示）。',
  },
  bank_limit: {
    title: 'バンク限界角',
    unit: '°',
    short: '車体が路面に対して傾けられる最大角度（ステップ接地・エッジ限界）。',
    detail:
      'カント角を加味した対路面角（ROAD LEAN）がこの値へ近づくとバンク限界警告（BANK）が点灯します。',
  },
  approach_speed: {
    title: '進入速度',
    unit: 'km/h',
    short: 'コーナー手前の直線で走っていると仮定する進入前の速度。',
    detail:
      '減速開始目安距離 d_brk は、この進入速度から推奨速度 v_ref まで減速するのに必要な手前距離として計算されます。',
  },
  reaction_time: {
    title: '反応時間',
    unit: 's',
    short: '危険を見つけてからブレーキが効き始めるまでの遅れ時間。',
    detail:
      '一般的に 0.6〜1.0 秒（標準 0.75 秒）。長いほど見通し停止限界速度 v_sight が低下します。',
  },
  apply_sight_cap: {
    title: '見通し距離による速度制限',
    short: '停止可能速度 v_sight を推奨速度 v_ref の上限として適用する設定。',
    detail:
      'サーキットなど見通しが確保できる想定で物理限界のみを見たい場合はオフにできます。公道解析ではオン推奨です。',
  },
  resample_step: {
    title: 'リサンプリング間隔',
    unit: 'm',
    short: '道路ポリラインを等間隔に再配置する点間距離。',
    detail:
      '細かい（5〜8m）ほど急なヘアピンを忠実に拾い、粗い（15〜20m）ほど道路データのガタつきを抑えます。',
  },
  smooth_window: {
    title: '平滑化ウィンドウ',
    unit: 'pt',
    short: '曲率計算前に頂点のギザつきをならす点数（Taubin平滑化）。',
    detail:
      '1pt で平滑化なし。上げすぎるとタイトコーナーの R が緩く（速度が高く）出やすくなるため 3pt 前後が標準です。',
  },
  max_corner_r: {
    title: 'コーナー検出最大R',
    unit: 'm',
    short: 'これ以下の曲率半径を「コーナー」として自動抽出する上限。',
    detail:
      'タイトな峠だけに絞りたい場合は 100〜140m、高速コーナーも拾いたい場合は 200〜300m へ広げます。',
  },
  arc_span: {
    title: '弧長 (arcSpanM)',
    unit: 'm',
    short: 'コーナー進入から脱出まで、道路カーブに沿って測った実距離。',
    detail:
      '旧版の直線距離（弦長）ではヘアピンで勾配が数倍に暴走していたため、v2 では実弧長で DEM 勾配を算出します。',
  },
  gdrive_sync: {
    title: 'Google ドライブ同期',
    short: 'OAuth 2.0 (drive.file) でマイドライブの専用JSONを双方向マージ同期。',
    detail:
      'CornerLab が作成した cornerlab_sync_v2.json のみへアクセスします。保存時刻が新しい方を優先し、削除履歴（トゥームストーン）で端末間の削除を反映します。スマホ利用時は HTTPS 公開URLを推奨します。',
  },
};

function escapeAttr(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/**
 * Renders an inline term text that shows a glossary tooltip on hover (PC) or tap (mobile).
 */
export function termLabel(key: string, label: string): string {
  const entry = GLOSSARY[key];
  if (!entry) return escapeAttr(label);
  return `<span class="cl-term" data-term="${escapeAttr(key)}" tabindex="0" role="button" aria-label="${escapeAttr(label)}の解説を表示">${escapeAttr(label)}</span>`;
}

/**
 * Renders a small standalone info button for terms placed inside interactive buttons/headers
 * so tapping it opens the glossary without toggling the parent control.
 */
export function termHintButton(key: string, ariaLabel?: string): string {
  const entry = GLOSSARY[key];
  if (!entry) return '';
  const label = ariaLabel ?? `${entry.title}の解説を表示`;
  return `<button type="button" class="cl-term-btn" data-term="${escapeAttr(key)}" aria-label="${escapeAttr(label)}">${icon('helpCircle', 12)}</button>`;
}

/**
 * Manages a single shared floating glossary popover supporting:
 * - PC hover/focus preview (hover: hover)
 * - Mobile/touch tap toggle (outside tap / close button / Escape dismisses)
 */
export class GlossaryPopoverController {
  private readonly root: HTMLElement;
  private readonly popoverEl: HTMLElement;
  private readonly hoverMq: MediaQueryList;
  private activeTermEl: HTMLElement | null = null;
  private pinnedByTap = false;
  private hoverShownAt = 0;
  private hideTimer: number | null = null;

  constructor(root: HTMLElement) {
    this.root = root;
    this.hoverMq = window.matchMedia('(hover: hover) and (pointer: fine)');

    this.popoverEl = document.createElement('div');
    this.popoverEl.className = 'cl-glossary-popover cl-hidden';
    this.popoverEl.setAttribute('role', 'tooltip');
    this.popoverEl.setAttribute('aria-live', 'polite');
    this.root.appendChild(this.popoverEl);

    this.root.addEventListener('pointerenter', this.onPointerEnter, true);
    this.root.addEventListener('pointerleave', this.onPointerLeave, true);
    this.root.addEventListener('focusin', this.onFocusIn, true);
    this.root.addEventListener('focusout', this.onFocusOut, true);
    this.root.addEventListener('click', this.onClick, true);
    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('resize', this.onViewportChange);
    window.addEventListener('scroll', this.onViewportChange, true);
  }

  public hide(): void {
    this.clearHideTimer();
    this.activeTermEl = null;
    this.pinnedByTap = false;
    this.popoverEl.classList.add('cl-hidden');
  }

  public destroy(): void {
    this.clearHideTimer();
    this.root.removeEventListener('pointerenter', this.onPointerEnter, true);
    this.root.removeEventListener('pointerleave', this.onPointerLeave, true);
    this.root.removeEventListener('focusin', this.onFocusIn, true);
    this.root.removeEventListener('focusout', this.onFocusOut, true);
    this.root.removeEventListener('click', this.onClick, true);
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('resize', this.onViewportChange);
    window.removeEventListener('scroll', this.onViewportChange, true);
    this.popoverEl.remove();
  }

  private clearHideTimer(): void {
    if (this.hideTimer !== null) {
      window.clearTimeout(this.hideTimer);
      this.hideTimer = null;
    }
  }

  private getTermTarget(target: EventTarget | null): HTMLElement | null {
    if (!(target instanceof Element)) return null;
    return target.closest('[data-term]') as HTMLElement | null;
  }

  private showFor(el: HTMLElement, pin: boolean): void {
    const key = el.dataset.term;
    if (!key) return;
    const entry = GLOSSARY[key];
    if (!entry) return;

    this.clearHideTimer();
    this.activeTermEl = el;
    this.pinnedByTap = pin;
    if (!pin) {
      this.hoverShownAt = Date.now();
    }

    const unitHtml = entry.unit
      ? `<span class="cl-glossary-unit">${escapeAttr(entry.unit)}</span>`
      : '';
    this.popoverEl.innerHTML = `
      <div class="cl-glossary-head">
        <div class="cl-glossary-title">${escapeAttr(entry.title)}${unitHtml}</div>
        <button type="button" class="cl-glossary-close" data-glossary-close aria-label="解説を閉じる">${icon('close', 12)}</button>
      </div>
      <div class="cl-glossary-short">${escapeAttr(entry.short)}</div>
      <div class="cl-glossary-detail">${escapeAttr(entry.detail)}</div>
    `;
    this.popoverEl.classList.remove('cl-hidden');
    this.positionPopover(el);
  }

  private positionPopover(anchor: HTMLElement): void {
    const rect = anchor.getBoundingClientRect();
    const popRect = this.popoverEl.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const pad = 10;

    // Prefer above anchor; flip below if insufficient top clearance
    let top = rect.top - popRect.height - 8;
    if (top < pad) {
      top = Math.min(vh - popRect.height - pad, rect.bottom + 8);
    }
    top = Math.max(pad, Math.min(vh - popRect.height - pad, top));

    let left = rect.left + rect.width / 2 - popRect.width / 2;
    left = Math.max(pad, Math.min(vw - popRect.width - pad, left));

    this.popoverEl.style.top = `${Math.round(top)}px`;
    this.popoverEl.style.left = `${Math.round(left)}px`;
  }

  private readonly onPointerEnter = (ev: PointerEvent): void => {
    if (!this.hoverMq.matches || ev.pointerType === 'touch') return;
    if (ev.target instanceof Element && ev.target.closest('.cl-glossary-popover')) {
      this.clearHideTimer();
      return;
    }
    const termEl = this.getTermTarget(ev.target);
    if (!termEl) return;
    this.showFor(termEl, false);
  };

  private readonly onPointerLeave = (ev: PointerEvent): void => {
    if (!this.hoverMq.matches || ev.pointerType === 'touch' || this.pinnedByTap) return;
    const leavingTerm = this.getTermTarget(ev.target);
    const leavingPopover =
      ev.target instanceof Element && Boolean(ev.target.closest('.cl-glossary-popover'));
    if (!leavingTerm && !leavingPopover) return;
    this.clearHideTimer();
    this.hideTimer = window.setTimeout(() => {
      if (!this.pinnedByTap) this.hide();
    }, 120);
  };

  private readonly onFocusIn = (ev: FocusEvent): void => {
    if (!this.hoverMq.matches) return;
    const termEl = this.getTermTarget(ev.target);
    if (!termEl) return;
    this.showFor(termEl, false);
  };

  private readonly onFocusOut = (): void => {
    if (this.pinnedByTap) return;
    this.clearHideTimer();
    this.hideTimer = window.setTimeout(() => {
      if (!this.pinnedByTap) this.hide();
    }, 100);
  };

  private readonly onClick = (ev: MouseEvent): void => {
    const target = ev.target instanceof Element ? ev.target : null;
    if (!target) return;

    if (target.closest('[data-glossary-close]')) {
      ev.preventDefault();
      ev.stopPropagation();
      this.hide();
      return;
    }

    if (target.closest('.cl-glossary-popover')) {
      return;
    }

    const termEl = this.getTermTarget(target);
    if (termEl) {
      // Prevent parent buttons/toggles/labels from firing when tapping glossary triggers
      ev.preventDefault();
      ev.stopPropagation();
      const justHovered = !this.pinnedByTap && Date.now() - this.hoverShownAt < 250;
      if (
        !justHovered &&
        this.activeTermEl === termEl &&
        this.pinnedByTap &&
        !this.popoverEl.classList.contains('cl-hidden')
      ) {
        this.hide();
      } else {
        this.showFor(termEl, true);
      }
      return;
    }

    if (!this.popoverEl.classList.contains('cl-hidden')) {
      this.hide();
    }
  };

  private readonly onKeyDown = (ev: KeyboardEvent): void => {
    if (ev.key === 'Escape' && !this.popoverEl.classList.contains('cl-hidden')) {
      this.hide();
      return;
    }
    if ((ev.key === 'Enter' || ev.key === ' ') && ev.target instanceof HTMLElement) {
      const termEl = ev.target.closest('.cl-term') as HTMLElement | null;
      if (termEl) {
        ev.preventDefault();
        this.showFor(termEl, true);
      }
    }
  };

  private readonly onViewportChange = (): void => {
    if (this.activeTermEl && !this.popoverEl.classList.contains('cl-hidden')) {
      if (!this.activeTermEl.isConnected) {
        this.hide();
        return;
      }
      this.positionPopover(this.activeTermEl);
    }
  };
}
