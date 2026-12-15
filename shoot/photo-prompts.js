/* 聖誕村攝影師：產圖的提示詞與檢查員的評分表。
   都是固定的英文，送到 OpenAI（產圖）與 Anthropic（檢查）；不含姓名、公司名、路徑、員工編號。
   人一律用「左起第 N 位」（person N）稱呼。
   產圖提示詞（站著三段、鐘樓坡坐著三段）與「填空」的字要和 style-prompts.md 的程式碼區塊逐字相同（tools/test-prompts.js 會比），
   填起來要和實驗送出的相同：站著的 12 份（research/fixed-bg-lab-2026-12-12/prompt-fixbg-*.txt，差在哪裡一條一條列在測試裡）、
   塔下巷與城門街（research/spot-layout-2026-12-13/spot-lab.js）、鐘樓坡（research/sit-lab-2026-12-13/sit-prompts.js）。
   一般腳本：瀏覽器裡是全域的 PhotoPrompts，Node 裡是 module.exports。 */
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.PhotoPrompts = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  var VERSION = '11';

  // ---------- 產圖（OpenAI） ----------
  /* 送出的圖：Image 1 合成圖（標準背景上疊著調亮、縮放過的原照，一塊長方形）、Image 2 空的標準背景、Image 3 起每張臉一張特寫；
     中世紀再接著每套衣服一張（{OUTFITS}；沒有送衣服的圖時是空的）。
     大括號是填空；[一個人的寫法|兩個人以上的寫法] 依人數二選一。 */
  var TEMPLATES = {
    real: `Image 1 is our finished photo of {SCENE} with a real photo of {PEOPLE} pasted onto it as a rectangle. The photo has only been cut out, scaled and brightened. Image 2 is the same picture without the photo: the empty scene, which shows what is behind the [person|people]. {FACES}

Edit Image 1: make the [person|people] part of the scene, as if they had been photographed there. The scene stays exactly as in Image 2. The [person stays|people stay] exactly as photographed, at the same position and the same size in the frame.
- Inside the pasted rectangle, keep only the [person|people]. Replace the photo's own background completely with the scene behind them, exactly as Image 2 shows it at that place: {THINGS}, in the same places, with the same colors and the same look. No part of the photo's background and no edge of the rectangle may remain.
- Outside the rectangle, change nothing at all.{COMPLETE}
- Remove everything in the rectangle that is not the [person|people], even large things and other people close to them, behind them or next to their hands (for example vehicles, other people's arms and bags, statues, walls, railings, water, rocks, plants), and show the {PLACE} there; [the person's pose|their poses] and hands stay exactly as they are, and they keep everything they wear, carry or hold.
- {FRAMING}

The people (the most important part): they are real people and must stay themselves. Do not redraw, improve, restyle or re-pose them. The only things that may change on them are the light and shadow falling on them (see Light) and their overall white balance.
- Faces: every face stays exactly as photographed, as in Image 1 and in its close-up: the same face shape, cheeks and jaw; the same eyes and eyelids, as narrow or as open as they are; the same eyebrows, nose, mouth and lips; the same skin with its texture; the same expression.
- Do not open or enlarge eyes. Do not add catchlights or highlights that are not in the photo. Do not change a smile, and do not open or close a mouth. Do not smooth or retouch skin. Do not slim, lengthen or reshape a face. Do not make anyone look younger or more polished.
- Hair: the same hair as photographed: the same bangs, covering what they cover in the photo, the same parting and volume, the same loose strands. Whoever wears a hat or cap keeps exactly the same one, with nothing added on top of it.
- Pose and hands: the same head angles, the same poses, the same hands. If a hand, hair or an object covers part of a face, it stays there; do not draw what it hides.
- Position and size: each person stays where they are in Image 1, at the same size, heads included. Do not move, enlarge, shrink, straighten or re-space anyone.
- Clothes, glasses, bags and shoes: the same as in Image 1, same garments and fabric colors.
- If you are unsure about any detail of a person, copy the photo; do not invent.

Light: the people must look as if they were photographed in this scene. Light them the way this {PLACE} lights them: {LIGHT}. If the light on them in Image 1 already fits, keep it; if it does not, for example hard sunlight, harsh shadows across a face or a strong color cast, relight them. Relighting changes only the light and shadow on them: faces, features and expressions stay exactly as photographed. Faces stay clear and not much darker than the scene; no hard shadow crosses a face; no flash look; skin is not deep orange.
- No spotlight, no strong side light, no rim light painted onto the people, no on-camera flash.
- The picture is exposed for the people: all faces clearly visible and about equally bright. The scene keeps its own brightness and colors.
- Their outline sits cleanly in the scene: no halo, no glow, no pasted-on edge.

{SKIN}

Style: one real photograph taken on location: the people stay a real photograph of themselves, and the scene keeps its own look. Do not change the style of the scene.

Exactly {PEOPLE} in the foreground, nobody else near them{FAR}. Do not add any text, letters, logos or watermark.`,

    vintage: `Image 1 is our finished photo of {SCENE} with a real photo of {PEOPLE} pasted onto it as a rectangle. The photo has only been cut out, scaled and brightened. Image 2 is the same picture without the photo: the empty scene, which shows what is behind the [person|people]. {FACES}{OUTFITS}

Edit Image 1: make the [person|people] part of the scene, as if they had been photographed there, and change their clothes as described below. The scene stays exactly as in Image 2. The [person stays|people stay] exactly as photographed, at the same position and the same size in the frame.
- Inside the pasted rectangle, keep only the [person|people]. Replace the photo's own background completely with the scene behind them, exactly as Image 2 shows it at that place: {THINGS}, in the same places, with the same colors and the same look. No part of the photo's background and no edge of the rectangle may remain.
- Outside the rectangle, change nothing at all{REACH}.{COMPLETE}
- Remove everything in the rectangle that is not the [person|people], even large things and other people close to them, behind them or next to their hands (for example vehicles, other people's arms and bags, statues, walls, railings, water, rocks, plants), and show the {PLACE} there; [the person's pose|their poses] and hands stay exactly as they are.
- {FRAMING}

The people (the most important part): they are real people and must stay themselves. Do not redraw, improve, restyle or re-pose them. The only things that may change on them are their {WORN}, as described below, the light and shadow falling on them (see Light) and their overall white balance.
- Faces: every face stays exactly as photographed, as in Image 1 and in its close-up: the same face shape, cheeks and jaw; the same eyes and eyelids, as narrow or as open as they are; the same eyebrows, nose, mouth and lips; the same skin with its texture; the same expression.
- Do not open or enlarge eyes. Do not add catchlights or highlights that are not in the photo. Do not change a smile, and do not open or close a mouth. Do not smooth or retouch skin. Do not slim, lengthen or reshape a face. Do not make anyone look younger or more polished.
- Hair: the same hair as photographed: the same bangs, covering what they cover in the photo, the same parting and volume, the same loose strands. {HATS}
- Pose and hands: the same head angles, the same poses, the same hands. If a hand, hair or an object covers part of a face, it stays there; do not draw what it hides.
- Position and size: each person stays where they are in Image 1, at the same size, heads included. Do not move, enlarge, shrink, straighten or re-space anyone. The new clothes follow each body's own outline and do not cover any part of a face{OVER}.
- Glasses: whoever wears glasses keeps the same glasses.
- If you are unsure about any detail of a person, copy the photo; do not invent.

Clothes: [the person|everyone] wears {DRESS} that look worn and lived in, not a costume party.[| From left to right:]
{CLOTHES}
- The sleeves end at the wrists, where they end in the photo. Bare hands stay bare. Modern jackets, backpacks and their straps, bags, phones and cords are gone; if a hand holds something modern, it holds a plain thing of that time in the same grip instead, for example a pair of wool mittens.
No zippers, hoodies, puffer jackets, jeans, T-shirts, sneakers, modern bags, phones or other modern items.

Light: the people must look as if they were photographed in this scene. Light them the way this {PLACE} lights them: {LIGHT}. If the light on them in Image 1 already fits, keep it; if it does not, for example hard sunlight, harsh shadows across a face or a strong color cast, relight them. Relighting changes only the light and shadow on them: faces, features and expressions stay exactly as photographed. Faces stay clear and not much darker than the scene; no hard shadow crosses a face; no flash look; skin is not deep orange.
- No spotlight, no strong side light, no rim light painted onto the people, no on-camera flash.
- The picture is exposed for the people: all faces clearly visible and about equally bright. The scene keeps its own brightness and colors.
- Their outline sits cleanly in the scene: no halo, no glow, no pasted-on edge.

{SKIN}

Style: a real photograph taken on location, with natural, neutral colors and a clean exposure; the people stay a real photograph of themselves, and the scene keeps its own look. Do not add film grain, faded colors, a vignette, a color cast or any old-photo effect; the old-film look is added afterwards.

Exactly {PEOPLE} in the foreground, nobody else near them{FAR}. Do not add any text, letters, logos or watermark.`,

    anime: `Image 1 is our finished picture: a hand-painted background of {SCENE}, from one frame of a hand-drawn Japanese animated feature film, with a real photo of {PEOPLE} pasted onto it as a rectangle. The photo has only been cut out, scaled and brightened. Image 2 is the same painting without the photo: the empty scene, which shows what is behind the [person|people]. {FACES}

Edit Image 1: redraw the [person as an animated character|people as animated characters], drawn by hand into this frame in the same style as the painting. The painting stays exactly as in Image 2. Keep the composition: [the|every] person stays where they are in Image 1, at the same size, with the same pose, head angle and hands.
- Inside the pasted rectangle, replace the photo's own background completely with the painting behind them, exactly as Image 2 shows it at that place: {THINGS}. No part of the photo's background and no edge of the rectangle may remain.
- Outside the rectangle, change nothing at all.{COMPLETE}
- Remove everything in the rectangle that is not the [person|people], even large things and other people close to them, behind them or next to their hands (for example vehicles, other people's arms and bags, statues, walls, railings, water, rocks, plants), and show the painted {PLACE} there.
- {FRAMING}

The people (the most important part): they become animated characters, but everyone who knows them must recognize them at first glance. Draw each person from Image 1 and from their close-up, not from a typical character:
- Face: the same face shape and width, cheeks and jaw; the same eye shape, with eyes the same size relative to the face, as narrow or as open as they are; the same eyebrows, nose and mouth; the same expression: the same smile, and a mouth that is open stays open.
- Do not enlarge eyes, shrink the chin or nose, slim the face, or make anyone look younger or cuter. No big shiny eyes, no chibi. {FACE_SIZE}
- Real proportions, not cartoon proportions: draw each head, hair and hat included, inside the outline it has in Image 1, and no bigger; the same for the hands and the shoulders.
- Hair: the same style, bangs, parting, length and color. Whoever wears a hat or cap keeps exactly the same one, with nothing added on top of it.
- Glasses only on whoever wears them, with the same frame shape and color.
- The same skin tone, age and build.
- If a hand, hair or an object covers part of a face, it stays there; do not draw what it hides.
- Clothes: the same garments, patterns and colors, and everything they wear, carry or hold, simplified into the drawing style.

Light: {LIGHT}. If the photo was taken in hard sunlight or with a flash, do not copy its bright and dark patches on the [face, the neck|faces, the necks] and the hands; draw the skin evenly lit, with one soft shadow tone under the chin and beside the nose. No orange or yellow light along the outline, no rim light, no backlight, no glow, no halo, no light-colored border around the hair, the hat, the clothes or the hands. The outer edge of [the|each] figure is the same thin dark line as the rest of the drawing, and the painting begins directly behind it.

Style: the [person is|people are] drawn by hand in the same style as the painting, not a photo pasted onto a painting.
- People: clean, confident, thin line art that fits the size of the figures; soft flat cel shading with one shadow tone and a few simple highlights; no photographic skin, hair or fabric texture.
- The painting keeps its own style and colors.

Exactly {PEOPLE} in the foreground, nobody else near them{FAR}. Do not add any text, letters, logos or watermark.`
  };

  /* 每個地點要填的字：kind 廣場、巷子、街道或室內（{PLACE}）、far 遠處有路人時最後一句多的半句（{FAR}）；
     背景裡沒有的東西，things 和 far 不能寫，不然模型會自己補畫：換背景時兩邊要一起改。
     每種風格：scene 場景（真實、中世紀含後面的標點，接 with a real photo）、things 背景裡有什麼、light 這裡的光。
     鐘樓坡不在這裡：那裡的人是坐著的，另外有三份範本（SIT）。 */
  var PLACES = {
    hall: {
      kind: 'square', far: '',
      real: {
        scene: 'a snowy Christmas market on a town square at blue hour,',
        things: 'the same buildings, market huts, lamps, lights and snow',
        light: 'the warm glow of the market huts, the string lights and the lit windows and arcades of the town hall, and the cool blue of the night sky, with at most a gentle, soft side light'
      },
      vintage: {
        scene: 'a snowy Christmas market in a Hanseatic merchant town around the year 1500, at dusk,',
        things: 'the same stone houses, market stalls, lanterns, garlands, fire baskets, people far away and snow',
        light: 'the soft, cool light of the dusk sky from above and the warm glow of the lanterns, candles and torches in front of them, with at most a gentle, soft side light'
      },
      anime: {
        scene: 'a snowy Christmas market on an old town square at blue hour',
        things: 'the same buildings, market huts, tree, lights, people far away and snow',
        light: 'soft, even evening light over the whole figure, the same at the edges as in the middle: slightly warm on the face and hands, slightly cool in the shadows; [the face|all faces] clearly visible. The lights of the market are far behind and too weak to reach the [person|people]'
      }
    },
    street: {
      kind: 'square', far: '',
      real: {
        scene: 'a small, snowy old-town square at Christmas, at blue hour, with a row of pastel gabled houses and a round stone tower, and',
        things: 'the same houses, doors, windows, walls, lights and snow',
        light: "the warm glow of the lit windows, the lantern beside the green house's door and the string lights, the golden light on the stone tower, and the cool blue of the evening sky and the snow, with at most a gentle, soft side light"
      },
      vintage: {
        scene: 'a small, snowy square in a Hanseatic merchant town around the year 1500, at dusk, with a row of gabled houses and a round stone tower, and',
        things: 'the same houses, doors, shutters, candles and snow',
        light: "the soft, cool light of the dusk sky from above and the warm glow of the candles in the windows, the iron lantern beside the green house's door and the fire baskets by the tower, with at most a gentle, soft side light"
      },
      anime: {
        scene: 'a small, snowy old-town square at Christmas, at blue hour, with a row of gabled houses and a round stone tower',
        things: 'the same houses, doors, windows and snow',
        light: 'soft, even evening light over the whole figure, the same at the edges as in the middle: slightly warm on the face and hands, slightly cool in the shadows; [the face|all faces] clearly visible. The lights of the houses are far behind and too weak to reach the [person|people]'
      }
    },
    room: {
      kind: 'room', far: '',
      real: {
        scene: 'the living room of an old house at Christmas, in the evening,',
        things: 'the same window, curtains, walls, fireplace, rug and floor',
        light: 'soft, even, warm indoor light from the front and from both sides, coming from the fireplace, the floor lamp, the Christmas tree lights and the warm walls, with only a little cool blue from the window behind them'
      },
      vintage: {
        scene: "the living room of a Hanseatic merchant's house around the year 1500, at Christmas, in the evening,",
        things: 'the same leaded window, curtains, walls, fireplace, rug and floor',
        light: 'soft, even, warm indoor light from the front and from both sides, coming from the log fire, the candles on the tall iron stand and on the windowsill, and the warm walls, with only a little cool blue from the window behind them'
      },
      anime: {
        scene: 'the living room of an old house at Christmas, in the evening',
        things: 'the same window, curtains, candles, walls, fireplace, rug and floor',
        light: 'soft, even, warm indoor light over the whole figure, the same at the edges as in the middle, with slightly cooler shadows; [the face|all faces] clearly visible'
      }
    },
    lane: {
      kind: 'lane', far: '; only the small passers-by far away stay as in Image 2',
      real: {
        scene: 'a snowy old-town lane at Christmas, at blue hour, with pastel houses on both sides and a tall, slender tower far behind, and',
        things: 'the same houses, shop windows, lantern, tower, lights and snow, and the same small, blurred passers-by far down the lane',
        light: 'the warm glow of the shop windows and of the lantern on the yellow house, the string lights above, and the cool blue of the evening sky and the snow, with at most a gentle, soft side light'
      },
      vintage: {
        scene: 'a snowy lane in a Hanseatic merchant town around the year 1500, at dusk, with old houses on both sides and a tall, slender tower far behind, and',
        things: 'the same houses, windows, candles, lantern, tower and snow, and the same small, blurred passers-by far down the lane',
        light: 'the soft, cool light of the dusk sky from above and the warm glow of the candles in the windows and of the iron lantern on the yellow house, with at most a gentle, soft side light'
      },
      anime: {
        scene: 'a snowy old-town lane at Christmas, at blue hour, with old houses on both sides and a tall, slender tower far behind',
        things: 'the same houses, shop windows, lantern, tower, lights and snow, and the same small passers-by far down the lane',
        light: 'soft, even evening light over the whole figure, the same at the edges as in the middle: slightly warm on the face and hands, slightly cool in the shadows; [the face|all faces] clearly visible. The lights of the shop windows and the lantern are too weak to reach the [person|people]'
      }
    },
    gate: {
      kind: 'street', far: '; only the small passers-by far away stay as in Image 2',
      real: {
        scene: 'the old gate of a snowy medieval town at Christmas, at blue hour, with two round stone towers and a street of old houses between them, and',
        things: 'the same stone towers, town wall, flower stalls, houses, lights and snow, and the same small, blurred passers-by far down the street',
        light: 'the golden light on the two stone towers, the warm glow of the flower stalls, the lit windows and the string lights, and the cool blue of the evening sky and the snow, with at most a gentle, soft side light'
      },
      vintage: {
        scene: 'the gate of a snowy Hanseatic merchant town around the year 1500, at dusk, with two round stone towers and a street of old houses between them, and',
        things: 'the same stone towers, town wall, stalls, houses, flames and snow, and the same small, blurred passers-by far down the street',
        light: 'the soft, cool light of the dusk sky from above and the warm glow of the torches at the towers, the lanterns of the stalls and the candles in the windows, with at most a gentle, soft side light'
      },
      anime: {
        scene: 'the old gate of a snowy medieval town at Christmas, at blue hour, with two round stone towers and a street of old houses between them',
        things: 'the same stone towers, town wall, flower stalls, houses, lights and snow, and the same small passers-by far down the street',
        light: 'soft, even evening light over the whole figure, the same at the edges as in the middle: slightly warm on the face and hands, slightly cool in the shadows; [the face|all faces] clearly visible. The lights of the towers, the stalls and the houses are far behind and too weak to reach the [person|people]'
      }
    }
  };

  /* 構圖那一句（{FRAMING}）：full 全身、cut 下緣切到人。{WHERE} 頭在畫面的哪裡、{SHARE} 人佔畫面高多少、{GROUND} 腳下換成什麼 */
  var FRAMING = {
    full: {
      real: 'The [person stands|people stand] {ON} and [is|are] shown in full, from the top of the head or hat to the soles of the shoes, as in Image 1: the [head|heads] {WHERE}, the shoes close to the bottom edge. Keep it that way: [both|all] feet and shoes stay exactly where they are. {GROUND}',
      vintage: "The [person stands|people stand] {ON} and [is|are] shown in full, from the top of the head or hat to the soles of the shoes, as in Image 1: the [head|heads] {WHERE}, the soles close to the bottom edge. Keep it that way: [both|all] feet stay exactly where they are, now in leather boots or shoes. The whole figure takes up {SHARE} of the picture's height; do not draw anyone bigger. {GROUND}",
      anime: "The [person stands|people stand] {ON} and [is|are] shown in full, from the top of the head or hat to the soles of the shoes, as in Image 1: the [head|heads] {WHERE}, the soles close to the bottom edge. Keep it that way: [both|all] feet stay exactly where they are. The whole figure takes up {SHARE} of the picture's height; do not draw anyone bigger. {GROUND}"
    },
    cut: 'The [person stands|people stand] {ON} and [is|are] cut off by the bottom edge of the picture, as in Image 1. Keep it that way: do not show more of the body, and do not move them up or down.',
    on: {
      square: { full: 'on the square', cut: 'on the square, close to the camera,' },
      room: { full: 'in the room', cut: 'in the room, a few steps in front of the window,' },
      lane: { full: 'in the lane', cut: 'in the lane, close to the camera,' },
      street: { full: 'on the street', cut: 'on the street, close to the camera,' }
    },
    ground: {                                               // 巷子、街道的地面也是積雪的石板，用 square 的寫法
      square: {
        real: 'Where the photo shows its own ground under and around the shoes, show the snowy cobblestones of Image 2 instead, with a soft, short contact shadow under each shoe and a few light footprints; no snow on the shoes or the clothes.',
        vintage: 'Where the photo shows its own ground under and around the shoes, show the snowy cobblestones of Image 2 instead, with a soft, short contact shadow under each boot or shoe and a few light footprints; no snow on the boots or the clothes.',
        anime: 'Where the photo shows its own ground under and around the shoes, paint the snowy ground of Image 2 instead, with a soft, short shadow under each shoe and a few light footprints; no snow on the shoes or the clothes.'
      },
      room: {
        real: 'Where the photo shows its own ground under and around the shoes, show the floor and the rug of Image 2 instead, with a soft, short contact shadow under each shoe; no snow on the shoes or the clothes.',
        vintage: 'Where the photo shows its own ground under and around the shoes, show the floor and the rug of Image 2 instead, with a soft, short contact shadow under each boot or shoe; no snow on the boots or the clothes.',
        anime: 'Where the photo shows its own ground under and around the shoes, paint the floor and the rug of Image 2 instead, with a soft, short shadow under each shoe; no snow on the shoes or the clothes.'
      }
    }
  };

  // 原照的邊切到人時才加（接在 Outside the rectangle 那句後面）
  var COMPLETE = " If an edge of the rectangle cuts off someone's shoulder, arm or hair, complete only that missing part, just outside the rectangle.";

  // 動畫的臉畫多細：頭高不到 100 px 用 small
  var SMALL_HEAD = 100;
  var FACE_SIZE = {
    small: 'The people are small in this wide frame, so draw each face with a few fine, simple lines, as in a wide shot of such a film: small, plain, dark eyes as narrow as in the close-up.',
    large: 'The [face is|faces are] fairly large in this frame: draw [it|them] with a few fine, precise lines that follow the lines of the [close-up|close-ups].'
  };

  /* 中世紀的衣服（每人自己選）。每套有一張圖（clothes/<鍵>.js，tools/make-clothes.py 做的），拍照時和照片、背景一起送，每次拍出來才一樣（12/14 定）：
     產圖的模型看圖，再加照圖寫的一句 look（每一件的顏色、領口、袖口）：只送圖的話，三個人站在一起會互相混到（試拍：褐色斗篷變成旁邊的綠）。look 只寫到腰，半身照才不會為了畫裙子把人拉遠；
     文字給檢查員看，也是放不下那麼多張圖、讀不到圖時的退路：full 全身、cut 下緣切到人（不提下襬、腰帶、鞋）。文字和圖要對得上。
     前三套（FIRST_CLOTHES）一開始就有，字不要動；其餘 12/14 加，依據在 style-prompts.md「衣服的依據」，樣子圖在 research/clothes-2026-12-14/。
     不寫高領（臉、脖子照原照）；帽子、頭巾另外寫在下面的 HEADWEAR；斗篷都敞開、從肩膀直直垂下（手要看得到，也不超出准改的範圍）。
     這裡寫的是第 1 種顏色；另外兩種在下面的 COLORS，名稱裡不寫顏色。 */
  var CLOTHES = {
    merchant: {
      zh: '富商（長外套）',
      look: 'a dark brown-black wool overcoat with wide elbow-length sleeves and a broad reddish-brown fur collar that runs down both sides of the front; under it a black doublet closed by a row of small dark buttons, a low white linen collar at the neck, and tight red sleeves buttoned along the forearms; a brown leather belt with a small flap purse',
      full: 'a long dark wool overcoat with wide sleeves and a broad brown fur collar, reaching below the knees, over a doublet with red sleeves; a leather belt with a purse; dark wool hose and leather boots.',
      cut: 'a dark wool overcoat with wide sleeves and a broad brown fur collar, over a doublet with red sleeves.'
    },
    lady: {
      zh: '商人婦（長禮服）',
      look: 'a deep red wool gown with a laced front, a gathered white chemise at the neckline and a cuff of brown-grey fur at the end of each sleeve; over it a brown wool cloak lined and edged with the same brown-grey fur; a brown leather belt with a small flap purse',
      full: 'an ankle-length deep red wool gown with a fitted bodice and fur-trimmed cuffs, a white linen chemise at the neckline, a belt with a small purse, and a fur-lined cloak with the hood down; plain leather shoes, their tips where the shoes are in the photo.',
      cut: 'a deep red wool gown with a fitted bodice and fur-trimmed cuffs, a white linen chemise at the neckline, and a fur-lined cloak with the hood down.'
    },
    young: {
      zh: '年輕商人（短外套）',
      look: 'a deep green wool coat with a collar of grey-brown fur and one band of the same fur down the middle of the front, plain green sleeves without fur at the cuffs, and a cream linen shirt at the neck; a brown leather belt with one long hanging end',
      full: 'a knee-length deep green wool coat lined and trimmed with grey squirrel fur, with a leather belt; dark wool hose and leather boots.',
      cut: 'a deep green wool coat lined and trimmed with grey squirrel fur, closed at the front.'
    },
    noble: {
      zh: '貴族夫人（金線百褶斗篷）',
      look: 'a finely pleated lilac wool cloak with vertical bands of gold braid, its front edges broad bands of white ermine with black spots; under it a pleated golden silk gown with long narrow sleeves; a fine gold chain',
      full: 'a long, finely pleated cloak of lilac wool with vertical bands of gold braid and a broad edge of white ermine fur down both sides of the front, worn open and hanging straight from the shoulders, over an ankle-length pleated gown of golden silk with long narrow sleeves; a fine gold chain; soft, flat, round-toed leather slip-on shoes, their tips where the shoes are in the photo.',
      cut: 'a finely pleated cloak of lilac wool with vertical bands of gold braid and a broad edge of white ermine fur down both sides of the front, worn open and hanging straight from the shoulders, over a pleated gown of golden silk with long narrow sleeves; a fine gold chain.'
    },
    brocade: {
      zh: '貴族小姐（金花錦緞禮服）',
      look: 'a deep red silk gown with large woven gold flowers all over, long narrow sleeves with a thin edge of cream-white fur at the cuffs, and a round neckline with a narrow gold band; a belt of square gold-colored plaques',
      full: 'an ankle-length gown of gold brocade with large woven flowers on a deep red silk ground, lined with white fur that shows only as a thin edge at the cuffs and the hem, with a fitted bodice, long narrow sleeves, a full skirt and a round neckline edged with a narrow gold band; a belt of gold-colored plaques; soft, flat, round-toed leather slip-on shoes, their tips where the shoes are in the photo.',
      cut: 'a gown of gold brocade with large woven flowers on a deep red silk ground, lined with white fur that shows only as a thin edge at the cuffs, with a fitted bodice, long narrow sleeves and a round neckline edged with a narrow gold band.'
    },
    cape: {
      zh: '貴族（白貂毛邊斗篷）',
      look: 'a golden-yellow wool cape with a collar and front edges of white ermine with black spots, closed at the neck by a round gold brooch; under it a plain light blue gown with a pleated skirt and long narrow sleeves',
      full: 'a golden-yellow wool cape reaching to the knees, edged with a broad band of white ermine fur and worn open at the front, over an ankle-length pleated gown of fine, soft light blue wool with long narrow sleeves and narrow gold bands above the hem; a round gold brooch at the neckline; soft, flat, round-toed leather slip-on shoes, their tips where the shoes are in the photo.',
      cut: 'a golden-yellow wool cape edged with a broad band of white ermine fur and worn open at the front, over a pleated gown of fine, soft light blue wool with long narrow sleeves; a round gold brooch at the neckline.'
    },
    striped: {
      zh: '富商夫人（條紋長斗篷）',
      look: 'a cloak with wide vertical stripes of rose and lilac and narrow bands of gold braid between them, with a cream lining; under it a salmon-pink gown laced down the front with light blue cord, with long narrow sleeves; a wide patterned belt in green and gold with a brown flap purse and a long double string of orange-red coral beads',
      full: 'a long cloak of wool in wide vertical stripes of rose and lilac that run from the shoulders to the hem, with narrow vertical bands of gold braid between the stripes and a cream lining, worn open and hanging straight from the shoulders, over an ankle-length salmon-pink wool gown with long narrow sleeves, laced down the front with light blue silk cord; a wide woven belt with a leather pouch and a long string of coral beads; flat, round-toed leather slip-on shoes, their tips where the shoes are in the photo.',
      cut: 'a cloak of wool in wide vertical stripes of rose and lilac that run straight down from the shoulders, with narrow vertical bands of gold braid between the stripes and a cream lining, worn open and hanging straight from the shoulders, over a salmon-pink wool gown with long narrow sleeves, laced down the front with light blue silk cord.'
    },
    damask: {
      zh: '商人婦（錦緞袖禮服）',
      look: 'a black wool gown with black velvet borders, a flat collar of brown fur on the shoulders, a gathered white shift at the neckline, and sleeves of red damask with a row of small gold buttons along the whole arm; a silver belt with a small dark red embroidered purse',
      full: 'an ankle-length black wool gown with black velvet borders and a brown marten fur collar lying flat on the shoulders, with sleeves of red damask closed by a row of small gilt buttons, and a white linen shift at the neckline; a silver belt with a small purse; flat, round-toed leather slip-on shoes, their tips where the shoes are in the photo.',
      cut: 'a black wool gown with black velvet borders and a brown marten fur collar lying flat on the shoulders, with sleeves of red damask closed by a row of small gilt buttons, and a white linen shift at the neckline.'
    },
    town: {
      zh: '平民（毛邊斗篷長裙）',
      look: 'a plum-grey wool cloak with a broad band of brown fur down both sides of the front; under it a brown laced bodice with long brown sleeves over a white shirt, and a mustard-yellow pleated skirt',
      full: 'a plum-grey wool cloak reaching to the knees, with a broad band of fur down both sides of the front, worn open, over a white linen shirt, a laced brown wool bodice with long sleeves and an ankle-length mustard-yellow pleated wool skirt; sturdy, flat, round-toed leather slip-on shoes, their tips where the shoes are in the photo.',
      cut: 'a plum-grey wool cloak with a broad band of fur down both sides of the front, worn open, over a white linen shirt and a laced brown wool bodice with long sleeves.'
    },
    craft: {
      zh: '工匠（白圍裙長裙）',
      look: 'a blue wool gown with plain narrow sleeves and a gathered white shift at the neckline, a fringed grey wool shawl over the shoulders and a plain white linen apron; a brown leather belt with a small flap purse',
      full: 'an ankle-length everyday gown of blue wool with a marked waist and plain narrow sleeves, a clean white linen apron, a white linen shift at the neckline and a grey wool shawl over the shoulders; a leather belt with a small pouch; sturdy, flat, round-toed leather slip-on shoes, their tips where the shoes are in the photo.',
      cut: 'an everyday gown of blue wool with plain narrow sleeves, a white linen shift at the neckline and a grey wool shawl over the shoulders.'
    },
    farm: {
      zh: '農家女（背心裙）',
      look: 'a dark blue sleeveless overdress over a white linen shirt with full sleeves gathered at the wrists, a large round silver brooch at the neckline, and a dark grey shoulder wrap edged with small bronze spirals; a knotted red and white woven belt with long fringed ends',
      full: 'a dark blue sleeveless wool overdress reaching below the knees over a white linen shirt with long full sleeves, a large round silver brooch at the neckline, a woven red and white belt, and a dark wool wrap edged with small bronze spirals over both shoulders; wool leg wraps and simple, flat, round-toed leather slip-on shoes, their tips where the shoes are in the photo.',
      cut: 'a dark blue sleeveless wool overdress over a white linen shirt with long full sleeves, a large round silver brooch at the neckline, and a dark wool wrap edged with small bronze spirals over both shoulders.'
    },
    velvet: {
      zh: '貴族（絲絨長袍）',
      look: 'a crimson velvet coat with wide sleeves and a broad collar of pale grey-white fur with dark spots that runs down both sides of the front; under it a black doublet closed by a row of small buttons; a heavy gold chain across the shoulders; a brown leather belt with a patterned cloth purse',
      full: 'a long coat of crimson velvet with wide sleeves and a broad shawl collar of soft, pale grey-white lynx fur with a few faint spots, worn open and reaching below the knees, over a black silk doublet; a heavy gold chain across the shoulders; a leather belt with a decorated purse; black wool hose and leather boots.',
      cut: 'a coat of crimson velvet with wide sleeves and a broad shawl collar of soft, pale grey-white lynx fur with a few faint spots, worn open, over a black silk doublet; a heavy gold chain across the shoulders.'
    },
    artisan: {
      zh: '工匠（皮背心）',
      look: 'a grey wool coat closed by a row of round brown buttons, with plain grey sleeves, under an open, sleeveless brown leather vest; a white linen shirt at the neck; a brown leather belt with a small flap purse',
      full: 'a hip-length grey wool coat with horn buttons under a plain, worn brown leather vest without pockets, and a white linen shirt at the neck; a leather belt with a small pouch; brown wool hose and leather boots.',
      cut: 'a grey wool coat with horn buttons under a plain, worn brown leather vest without pockets, and a white linen shirt at the neck.'
    },
    farmer: {
      zh: '農夫（羊皮背心）',
      look: 'a brown wool pullover coat with plain brown sleeves under an open, sleeveless vest of pale cream-colored fleece; a knotted red and cream woven belt with fringed ends',
      full: 'a brown wool pullover coat reaching to the knees, with an open, sleeveless sheepskin vest over it, the pale fleece on the outside; a woven belt; grey wool trousers, wool leg wraps and leather boots.',
      cut: 'a brown wool pullover coat with an open, sleeveless sheepskin vest over it, the pale fleece on the outside.'
    }
  };
  /* 每套三種顏色（12/14 你要的：幾個人選同一套也不會一模一樣）。第 1 種就是上面寫的那一套。
     第 2、3 種的圖是 tools/make-clothes.py 在電腦上換的色，剪裁、毛邊、釦子都一樣；文字也只換 swap 列的那幾個字，其餘一個字不動。
     dot 是選單上的色點（主色、另一塊布的顏色），從圖量的，調亮到深色底上看得清楚。顏色的依據在 style-prompts.md「衣服的依據」。 */
  var COLORS = {
    merchant: [
      { zh: '黑褐配紅', dot: ['#554942', '#963d37'] },
      { zh: '深藍配赭黃', dot: ['#3b5777', '#a07337'], swap: [['dark brown-black wool overcoat', 'dark blue wool overcoat'], ['dark wool overcoat', 'dark blue wool overcoat'], ['red sleeves', 'ochre-yellow sleeves']] },
      { zh: '酒紅配黑', dot: ['#8a3f43', '#504742'], swap: [['dark brown-black wool overcoat', 'dark wine-red wool overcoat'], ['dark wool overcoat', 'dark wine-red wool overcoat'], ['red sleeves', 'black sleeves']] }
    ],
    lady: [
      { zh: '深紅', dot: ['#8d3531'] },
      { zh: '深藍', dot: ['#3c5c82'], swap: [['deep red wool gown', 'deep blue wool gown']] },
      { zh: '深綠', dot: ['#42614a'], swap: [['deep red wool gown', 'deep green wool gown']] }
    ],
    young: [
      { zh: '深綠', dot: ['#4f5f45'] },
      { zh: '深藍', dot: ['#3a5a7e'], swap: [['deep green wool coat', 'deep blue wool coat'], ['plain green sleeves', 'plain blue sleeves']] },
      { zh: '磚紅', dot: ['#9d4d3c'], swap: [['deep green wool coat', 'brick-red wool coat'], ['plain green sleeves', 'plain brick-red sleeves']] }
    ],
    noble: [
      { zh: '淡紫配金', dot: ['#886878', '#aa7b35'] },
      { zh: '藍配金', dot: ['#45648b', '#aa7b35'], swap: [['lilac wool cloak', 'blue wool cloak'], ['cloak of lilac wool', 'cloak of blue wool']] },
      { zh: '酒紅配象牙白', dot: ['#9e404c', '#b19f80'], swap: [['lilac wool cloak', 'wine-red wool cloak'], ['cloak of lilac wool', 'cloak of wine-red wool'], ['golden silk gown', 'ivory silk gown'], ['gown of golden silk', 'gown of ivory silk']] }
    ],
    brocade: [
      { zh: '紅配金', dot: ['#903f35'] },
      { zh: '藍配金', dot: ['#2f5886'], swap: [['deep red silk', 'deep blue silk']] },
      { zh: '綠配金', dot: ['#386349'], swap: [['deep red silk', 'deep green silk']] }
    ],
    cape: [
      { zh: '金黃配淺藍', dot: ['#ba832f', '#73818b'] },
      { zh: '深紅配米白', dot: ['#ab4043', '#b1a38c'], swap: [['golden-yellow wool cape', 'deep red wool cape'], ['light blue gown', 'cream gown'], ['light blue wool', 'cream wool']] },
      { zh: '藍配粉紅', dot: ['#426992', '#b38787'], swap: [['golden-yellow wool cape', 'deep blue wool cape'], ['light blue gown', 'rose-pink gown'], ['light blue wool', 'rose-pink wool']] }
    ],
    striped: [
      { zh: '淡紫配粉橘', dot: ['#896b77', '#b9705e'] },
      { zh: '綠配黃', dot: ['#647250', '#b99e69'], swap: [['stripes of rose and lilac', 'stripes of straw yellow and moss green'], ['salmon-pink gown', 'straw-yellow gown'], ['salmon-pink wool gown', 'straw-yellow wool gown']] },
      { zh: '藍配米白', dot: ['#45648b', '#b9ab94'], swap: [['stripes of rose and lilac', 'stripes of cream and blue'], ['salmon-pink gown', 'cream gown'], ['salmon-pink wool gown', 'cream wool gown']] }
    ],
    damask: [
      { zh: '黑配紅', dot: ['#454544', '#983b2d'] },
      { zh: '深藍配金黃', dot: ['#395372', '#9c702c'], swap: [['black wool gown', 'dark blue wool gown'], ['red damask', 'golden-yellow damask']] },
      { zh: '酒紅配黑', dot: ['#833e41', '#48464e'], swap: [['black wool gown', 'dark wine-red wool gown'], ['red damask', 'black damask']] }
    ],
    town: [
      { zh: '紫灰配芥黃', dot: ['#75606a', '#ab7827'] },
      { zh: '苔綠配磚紅', dot: ['#646d53', '#b4614a'], swap: [['plum-grey wool cloak', 'moss-green wool cloak'], ['mustard-yellow pleated', 'brick-red pleated']] },
      { zh: '灰藍配米白', dot: ['#637283', '#ae9f88'], swap: [['plum-grey wool cloak', 'grey-blue wool cloak'], ['mustard-yellow pleated', 'cream pleated']] }
    ],
    craft: [
      { zh: '藍', dot: ['#46597a'] },
      { zh: '磚紅', dot: ['#a05449'], swap: [['blue wool', 'brick-red wool']] },
      { zh: '苔綠', dot: ['#646d4f'], swap: [['blue wool', 'moss-green wool']] }
    ],
    farm: [
      { zh: '深藍', dot: ['#465070'] },
      { zh: '深紅', dot: ['#924742'], swap: [['dark blue sleeveless', 'dark red sleeveless']] },
      { zh: '深綠', dot: ['#47624a'], swap: [['dark blue sleeveless', 'dark green sleeveless']] }
    ],
    velvet: [
      { zh: '深紅', dot: ['#7f2c33'] },
      { zh: '深藍', dot: ['#26507c'], swap: [['crimson velvet', 'dark blue velvet']] },
      { zh: '深綠', dot: ['#32573e'], swap: [['crimson velvet', 'dark green velvet']] }
    ],
    artisan: [
      { zh: '灰', dot: ['#726860'] },
      { zh: '藍', dot: ['#576e85'], swap: [['grey wool coat', 'dull blue wool coat'], ['plain grey sleeves', 'plain dull blue sleeves']] },
      { zh: '苔綠', dot: ['#616d42'], swap: [['grey wool coat', 'moss-green wool coat'], ['plain grey sleeves', 'plain moss-green sleeves']] }
    ],
    farmer: [
      { zh: '褐', dot: ['#775945'] },
      { zh: '藍', dot: ['#4d6781'], swap: [['brown wool pullover coat', 'dull blue wool pullover coat'], ['plain brown sleeves', 'plain dull blue sleeves']] },
      { zh: '磚紅', dot: ['#9d5343'], swap: [['brown wool pullover coat', 'brick-red wool pullover coat'], ['plain brown sleeves', 'plain brick-red sleeves']] }
    ]
  };
  // 第 2、3 種顏色各自算一套（merchant-2、merchant-3），後面的圖、提示詞、檢查員看的文字就都是那個顏色的
  function keyOf(base, i) { return i ? base + '-' + (i + 1) : base; }
  function baseOf(k) { return k.split(/[-+]/)[0]; }
  Object.keys(COLORS).forEach(function (base) {
    COLORS[base].forEach(function (c, i) {
      if (!i) return;
      var o = CLOTHES[keyOf(base, i)] = { zh: CLOTHES[base].zh + '，' + c.zh };
      ['look', 'full', 'cut'].forEach(function (p) { o[p] = c.swap.reduce(function (text, s) { return text.split(s[0]).join(s[1]); }, CLOTHES[base][p]); });
    });
  });
  // 一套有哪幾種顏色；選了這一套先給別人還沒用的顏色（照順序），三種都有人用了就給最少人用的。taken：其他人現在穿的
  function colorsOf(base) { return COLORS[base].map(function (c, i) { return { key: keyOf(base, i), zh: c.zh, dot: c.dot }; }); }
  function freeColor(base, taken) {
    var keys = colorsOf(base).map(function (c) { return c.key; });
    var used = keys.map(function (k) { return taken.filter(function (t) { return t === k; }).length; });
    return keys[used.indexOf(Math.min.apply(null, used))];
  }
  /* 頭飾（12/14 你要的）：每套衣服配一種，三種顏色共用。每一位自己勾要不要戴；照片裡已經戴著帽子的人不勾（帽子底下的頭髮沒拍到，不能叫模型補）。
     圖在 clothes/heads.js（tools/make-headwear.py 剪的，只有頭飾、沒有頭），頁面把它貼在那一套衣服圖的脖子上面，合成一張再送，所以張數不變。
     look 照圖寫：給產圖的模型對照，也給檢查員看。誰配哪一種的依據在 style-prompts.md「頭飾的依據」。
     帽緣要停在髮際線：再低，貼回原照的臉時就會切到帽子（research/headwear-2026-12-14/log.md）。 */
  var HEADWEAR = {
    merchant: { zh: '深棕氈帽，棕毛邊', look: 'a round dark brown felt hat with a turned-up brim of brown fur' },
    lady: { zh: '白亞麻小帽，花飾，後垂白紗', look: 'a small, close-fitting white linen cap with a row of gilt flowers along its front edge, and a white linen veil that hangs from under it behind the hair' },
    young: { zh: '棕氈帽，雉雞羽毛', look: 'a brown felt hat with a narrow turned-up brim and one striped pheasant feather' },
    noble: { zh: '金錦緞小圓帽，一排珍珠', look: 'a small round cap of gold brocade with a row of pearls along its front edge' },
    brocade: { zh: '鑲珍珠的細頭冠', look: 'a narrow gilt circlet with a low scalloped upper edge, set with pearls' },
    cape: { zh: '白貂毛邊小圓帽', look: 'a round, flat-topped cream wool cap with a broad band of white ermine with black spots' },
    striped: { zh: '黑絲絨貝雷帽，白羽毛', look: 'a black velvet beret with one white feather and a small gold brooch' },
    damask: { zh: '白亞麻小帽，鍍金花飾', look: 'a small, close-fitting white linen cap with a row of gilt flowers along its front edge' },
    town: { zh: '紅棕小圓帽，毛邊', look: 'a round reddish-brown wool cap with a turned-up edge of brown fur' },
    craft: { zh: '白亞麻頭巾', look: 'a plain white linen kerchief over the top of the head, tied behind the neck' },
    farm: { zh: '紅白織帶，小青銅管', look: 'a woven red and white headband with a row of small bronze spirals along its upper edge' },
    velvet: { zh: '黑絲絨貝雷帽，金徽章', look: 'a wide black velvet beret with a round gold badge and a small white feather' },
    artisan: { zh: '灰棕氈帽，捲邊', look: 'a plain grey-brown felt cap with a rolled edge' },
    farmer: { zh: '棕氈帽，羊皮邊', look: 'a round brown felt cap with a turned-up edge of cream-colored sheepskin' }
  };
  // 拍照時每位的衣服用這個鍵：後面加「+」＝連那一套的頭飾一起（merchant-2+）。同一套有戴、沒戴的是兩張圖
  function wearKey(k, hat) { return k + (hat ? '+' : ''); }
  function hatOn(k) { return k.slice(-1) === '+'; }
  function plainOf(k) { return hatOn(k) ? k.slice(0, -1) : k; }
  function hatText(k) { return hatOn(k) ? ' On the head: ' + HEADWEAR[baseOf(k)].look + '.' : ''; }
  function anyHat(cl) { return (cl || []).some(hatOn); }

  // 選單的排法：貴族 → 商人 → 平民。每套剛好出現一次（顏色另外選）
  var CLOTHES_MENU = [
    { zh: '女裝', keys: ['noble', 'brocade', 'cape', 'striped', 'damask', 'lady', 'town', 'craft', 'farm'] },
    { zh: '男裝', keys: ['velvet', 'merchant', 'young', 'artisan', 'farmer'] }
  ];
  // 衣服那一段的第一句：大家選的都是前三套就用 merchants（試拍過的寫法），有一套後加的就用 all
  var FIRST_CLOTHES = ['merchant', 'lady', 'young'];
  var DRESS = {
    merchants: 'the winter dress of Hanseatic merchants of the Baltic around the year 1500, made of real wool, fur, linen and leather',
    all: 'the winter dress of nobles, merchants and common people on the Baltic around the year 1500, made of real wool, silk, velvet, fur, linen and leather'
  };
  function dressOf(cl) {
    return cl.every(function (k) { return FIRST_CLOTHES.indexOf(baseOf(k)) >= 0; }) ? DRESS.merchants : DRESS.all;
  }

  /* 一次最多送幾張圖（OpenAI 的上限，12/14 查官方文件）。衣服以外的圖：站著是合成圖、空的背景、每張臉；鐘樓坡是合成圖、整個人、臉、空的背景。
     6 位各穿不同的是 14 張；超過就整組用文字，不會有人看圖、有人看字。 */
  var MAX_IMAGES = 16;
  function plainImages(n, sit) { return sit ? 4 : 2 + n; }
  // 要送哪幾張衣服的圖：同一套同一個顏色只送一張，照由左到右第一次出現的順序
  function outfitsOf(cl) { return cl.filter(function (k, i) { return cl.indexOf(k) === i; }); }
  function outfitsFit(n, cl, sit) { return plainImages(n, sit) + outfitsOf(cl).length <= MAX_IMAGES; }
  var OUTFIT = {
    one: ' {FROM} shows the new clothes, one complete outfit on a headless linen dress form.',
    many: ' {FROM} {JOIN} {TO} show the new clothes, one complete outfit each, on headless linen dress forms.',
    line: 'the outfit in {AT}: {LOOK}.',
    same: '- Put exactly these clothes on the {WHO}: the same garments, cut, lengths, colors, fabrics, patterns, fur, trims, buttons, lacing, belts, bags, jewelry and shoes as in the {PICTURE}, nothing left out and nothing added. Only the folds change: the clothes follow the {OWN} own body and pose.',
    full: ' The shoes stand where the shoes are in the photo; under an ankle-length gown only their tips show.',
    cut: ' The bottom edge of the picture cuts the {OUTFITS} off together with the {WHO}: do not show more of the body to fit in the rest.',
    apart: '- Keep the outfits apart, also where people stand close together: no color, fur, cuff, collar or other part of one outfit goes to another person.',
    neck: '- A modern collar, scarf or zipper that only covers the neck is gone; the neckline is the one in the {PICTURE}.',
    only: '- Take only the {TAKE} from the {PICTURE}: not the dress form, its linen neck and hands, its pose or its proportions, and not its light or its grey background.'
  };
  /* 有人戴頭飾時多的字。one 一張圖、all 每張圖都有、some 只有其中幾張（{WHICH}）：接在「哪幾張是衣服」後面；
     line：怎麼戴。{WHO} 誰戴（動詞跟著）、{FROM} 照圖的還是照上面寫的。
     hair：頭髮那一條的後半句，on 大家都戴、some 有人戴有人不戴（{WHO}）；沒人戴就是原本的寫法（HATS_OFF）。 */
  var HEADS = {
    one: ' Above the dress form, the same picture shows the headwear that goes with the outfit.',
    all: ' Above each dress form, the same picture shows the headwear that goes with the outfit.',
    some: ' In {WHICH}, the headwear that goes with the outfit is shown above the dress form.',
    line: "- Headwear: {WHO} the headwear {FROM}: the same shape, color, material and ornaments, in the natural size for that head. It sits on top of the photographed hair, high on the head, with its front edge at the hairline and never down on the forehead: the forehead, the bangs and the hair beside the face stay in full view, exactly as in the photo. No brim, veil, feather or band covers any part of a face, and the headwear throws no dark shadow on it.",
    on: 'New headwear goes on top of this hair, high on the head, as described under Clothes; it covers nothing but the top of the hair. No other hats, hoods or headscarves.',
    some_hair: '{WHO} new headwear on top of this hair, high on the head, as described under Clothes; it covers nothing but the top of the hair. Everyone else gets none: whoever of them wears a hat or cap keeps exactly the same one, with nothing added on top of it. No other hats, hoods or headscarves.'
  };
  var HATS_OFF = {
    stand: 'Whoever wears a hat or cap keeps exactly the same one, with nothing added on top of it. No other hats, hoods or headscarves: every head and hairline stays as in the photo.',
    sit: 'If the person wears a hat or cap, it is exactly the same one, with nothing added on top of it. No other hat, hood or headscarf.'
  };
  // 「第 1 位和第 3 位」：The 1st and the 3rd person from the left
  function someWho(cl, verb) {
    var w = cl.map(function (k, i) { return hatOn(k) ? 'the ' + ordinal(i + 1) : ''; }).filter(Boolean);
    return (w.length > 1 ? w.slice(0, -1).join(', ') + ' and ' : '') + w[w.length - 1] + ' person from the left ' + verb + (w.length > 1 ? '' : 's');
  }
  // 範本裡和頭飾有關的空格
  function hatFill(n, cl, sit) {
    var on = anyHat(cl), all = on && cl.every(hatOn), who = on && !all ? someWho(cl, 'get') : '';
    return {
      HATS: !on ? HATS_OFF[sit ? 'sit' : 'stand'] : all ? HEADS.on : put(HEADS.some_hair, { WHO: who.charAt(0).toUpperCase() + who.slice(1) }),
      WORN: on ? 'clothes and headwear' : 'clothes',
      OVER: on ? ', and nothing but the new headwear covers hair' : ' or the hair',
      REACH: on ? ', except where the new headwear reaches above it' : '',
      TOPPED: on ? 'the new headwear on top of the hair, ' : '',
      CROWN: on ? 'hair included; the new headwear comes on top of that' : 'hair and hat included'
    };
  }
  function put(text, fill) {
    Object.keys(fill).forEach(function (k) { text = text.split('{' + k + '}').join(fill[k]); });
    return text;
  }
  /* 衣服那一段要填的字。how：full、cut、sit；outfits：一起送的衣服的圖（outfitsOf 的順序），沒有就整組用文字。 */
  function clothesFill(n, cl, how, outfits) {
    if (cl.length !== n) throw new Error('clothes: one per person');
    cl.forEach(function (k) { if (!has(CLOTHES, plainOf(k))) throw new Error('unknown clothes'); });
    var wearers = n === 1 ? 'the person wears' : cl.every(hatOn) ? 'everyone wears' : anyHat(cl) ? 'only ' + someWho(cl, 'wear') : '';
    var headLine = function (from) { return anyHat(cl) ? [put(HEADS.line, { WHO: wearers, FROM: from })] : []; };
    var who = function (i) { return '- ' + (n === 1 ? 'The person' : 'The ' + ordinal(i + 1) + ' person from the left') + ': '; };
    if (!outfits || !outfits.length) {
      return { OUTFITS: '', CLOTHES: cl.map(function (k, i) { return who(i) + (how === 'sit' ? wornText(k, true) : CLOTHES[plainOf(k)][how] + hatText(k)); }).concat(headLine('named above')).join('\n') };
    }
    if (outfits.join() !== outfitsOf(cl).join()) throw new Error('bad outfits');
    if (!outfitsFit(n, cl, how === 'sit')) throw new Error('too many images');
    var first = plainImages(n, how === 'sit') + 1, m = outfits.length, name = function (i) { return 'Image ' + (first + i); };
    var word = { WHO: n > 1 ? 'people' : 'person', OWN: n > 1 ? "people's" : "person's", PICTURE: m > 1 ? 'pictures' : 'picture', OUTFITS: n > 1 ? 'outfits' : 'outfit', TAKE: anyHat(cl) ? 'clothes and the headwear' : 'clothes' };
    var topped = outfits.map(function (k, i) { return hatOn(k) ? name(i) : ''; }).filter(Boolean);       // 哪幾張有頭飾
    var above = !topped.length ? '' : topped.length < m ? put(HEADS.some, { WHICH: (topped.length > 1 ? topped.slice(0, -1).join(', ') + ' and ' : '') + topped[topped.length - 1] }) : m > 1 ? HEADS.all : HEADS.one;
    return {
      OUTFITS: put(m > 1 ? OUTFIT.many : OUTFIT.one, { FROM: name(0), JOIN: m > 2 ? 'to' : 'and', TO: name(m - 1) }) + above,
      CLOTHES: cl.map(function (k, i) { return who(i) + put(OUTFIT.line, { AT: name(outfits.indexOf(k)), LOOK: CLOTHES[plainOf(k)].look }) + hatText(k); })
        .concat([put(OUTFIT.same + (OUTFIT[how] || ''), word)], m > 1 ? [OUTFIT.apart] : [], headLine('from the ' + word.PICTURE), [put(OUTFIT.neck, word), put(OUTFIT.only, word)]).join('\n')
    };
  }
  // 一套衣服的文字（有戴頭飾就連頭飾），給檢查員看、坐著時用：拿掉「鞋尖在照片裡鞋子的位置」
  function wornText(k, full) { return CLOTHES[plainOf(k)][full ? 'full' : 'cut'].replace(', their tips where the shoes are in the photo', '') + hatText(k); }

  // 膚色句（勾了膚色校正才加，真實、中世紀；動畫的提示詞沒有這個欄位）
  var SKIN_SENTENCE = "Skin: keep each person's own skin tone. In the warm evening light it stays natural: not orange, not grey, not pink, and no more saturated than in Image 1.";

  // ---------- 鐘樓坡（坐著的獨照） ----------
  /* 一個人，不管照片是什麼姿勢，都坐在矮石牆上（photo-sit.js）。送四張圖：Image 1 標準背景上放著原照的頭（橢圓）和灰色的無頭假人、
     Image 2 原照裡的整個人、Image 3 臉的特寫、Image 4 空的標準背景。
     [平常的寫法|臉被手擋到的寫法] 二選一：臉被手擋到時，Image 1 放的是原照的整個上半身，手臂和手照原照，假人沒有手臂。 */
  var SIT = {
    placed: {
      head: "with two things placed on it. The first is the head of one real person: an oval cut out of a real photo, only scaled and brightened, already at the exact place and the exact size where this person's head belongs. The second, below it, is a plain grey dummy without a head: it only marks where the person sits, how large the body is and how the arms and legs lie. Image 2 is the photo the head comes from: the same person, with their own clothes, build, hands and shoes. Image 3 is an enlarged close-up of the person's face, cut from the same photo and only brightened.",
      arms: "with two things placed on it. The first is the upper body of one real person, with the head, both arms and the hands: a piece cut out of a real photo, only scaled and brightened, already at the exact place and the exact size where it belongs. The second, below it, is a plain grey dummy without a head and arms: it only marks where the person sits, how large the body is and how the legs lie. Image 2 is the photo the piece comes from: the same person, with their own clothes, build, hands and shoes. Image 3 is an enlarged close-up of the person's face, cut from the same photo and only brightened."
    },
    // side 側坐、front 面向鏡頭、arms 臉被手擋到（一律面向鏡頭）
    pose: {
      side: 'the person sits sideways on top of the low stone wall, their back next to the corner of the coral-red wall, the body turned three quarters to the right, toward the town. Both knees are up, both shoes stand flat on top of the stone wall, the forearms rest on the knees and the hands are loosely clasped in front of the nearer knee. A relaxed, natural pose. The face looks the same way as in Image 1.',
      front: 'the person sits on top of the low stone wall and faces the camera, with the town behind them. The thighs point toward the camera, the knees bend over the front edge of the wall, and the lower legs hang down side by side in front of the wall, the shoes a little above the snowy ground. The arms hang down naturally and both hands rest on the thighs. A relaxed, natural pose. The head is turned the same way as in Image 1, and the face looks the same way.',
      arms: 'the person sits on top of the low stone wall and faces the camera, with the town behind them. The thighs point toward the camera, the knees bend over the front edge of the wall, and the lower legs hang down side by side in front of the wall, the shoes a little above the snowy ground. Both arms stay exactly as the piece shows them: the same elbows and forearms, each hand in the same place with the same fingers, and each hand joined to its own arm through its own sleeve. Where an arm leaves the piece before its hand, let it continue naturally, with the hand resting on the thigh. The person has exactly two arms and two hands; a hand that is at the face is not drawn again on the legs. A relaxed, natural pose. The head is turned the same way as in Image 1, and the face looks the same way.'
    },
    // 坐著的地方：真實版靠紅牆那一段本來就沒有雪，另外兩種風格的牆頂有雪
    contact: {
      side: {
        real: 'the seat and the soles of the shoes touch the stone, with soft, short contact shadows. The thin snow under the shoes is pressed flat; no snow on the shoes or the clothes.',
        vintage: 'the seat and the soles of the boots touch the stone, with soft, short contact shadows. Where they sit and where the boots stand, the snow on top of the wall has been swept away down to the bare stone; no snow on the boots or the clothes.',
        anime: 'the seat and the soles of the shoes touch the stone, with a soft, short shadow. Where they sit and where the shoes stand, the snow on top of the wall has been swept away down to the bare painted stone; no snow on the shoes or the clothes.'
      },
      front: {
        real: 'the seat and the thighs rest on the stone, with soft, short contact shadows, and the lower legs throw a soft shadow on the front of the wall. The shoes hang freely; no snow on the shoes or the clothes.',
        vintage: 'the seat and the thighs rest on the stone, with soft, short contact shadows, and the lower legs throw a soft shadow on the front of the wall. Where they sit, the snow on top of the wall has been swept away down to the bare stone. The boots hang freely; no snow on the boots or the clothes.',
        anime: 'the seat and the thighs rest on the stone, with a soft, short shadow. Where they sit, the snow on top of the wall has been swept away down to the bare painted stone. The shoes hang freely; no snow on the shoes or the clothes.'
      }
    },
    // 原照的邊切到頭髮時才加（實驗沒試過）
    complete: " If an edge of the photo cuts off part of the person's hair or hat, complete only that missing part."
  };
  var SIT_TEMPLATES = {
    real: `Image 1 is our finished photo of a viewing terrace high above a snowy medieval town at Christmas, at blue hour, {PLACED} Image 4 is the same picture without the [head|piece] and the dummy: the empty scene.

Edit Image 1: make this one person sit on the low stone wall, as if they had been photographed there. [Keep the head that is already there, and replace the grey dummy with the person's own body in their own clothes.|Keep the head, the hands and the position of both arms that are already there, and replace the grey dummy with the rest of the person's own body in their own clothes.] The rest of the scene stays exactly as in Image 4.
- Pose: {POSE}
- Follow the dummy for the position, the size and the pose[: the seat, the knees, the hands and the shoes| of the lower body: the seat, the knees and the shoes] stay where the dummy has them.[| The dummy has no arms: they are in the piece above it.] The dummy is rough, so draw natural anatomy and natural clothes: [a neck that joins the head and the shoulders, real shoulders and sleeves|a waist that joins the upper body and the legs], hands with five fingers, trousers and a jacket that fold the way they do on a sitting person. Nothing grey and no outline of the dummy may remain.[ The pose of the arms and hands in Image 2 does not count.|]
- Size: the head sets the size of the whole person. From the top of the head to the stone they sit on is a little less than a third of the picture's height. Do not draw the person or the head any bigger.
- [Inside the oval, keep only the person's head with the hair or hat and the neck.|Inside the piece, keep only the person.] Replace the photo's own background in the [oval|piece] completely with what is behind it in this scene, exactly as Image 4 shows it: the dusk sky, the sea on the horizon, the trees and the roofs, continuing without a break. No edge of the [oval|piece] may remain.{COMPLETE}
- The person really sits there: {CONTACT}
- Change nothing else: the coral-red wall and its lantern, the low stone wall and its snow, the roofs, the round towers, the church spire, the sea and the sky stay in the same places, with the same colors and the same look. Do not move, crop or zoom the scene. The low stone wall keeps its exact height and shape: its top and its front edge run exactly where Image 4 shows them, from the red wall to the right edge of the picture. If the person does not fit, draw the body smaller; never lower or move the wall.

The person (the most important part): a real person who must stay themselves. Only the pose of the body is new. The head is a photograph: do not redraw, improve or restyle it. The only things that may change on it are the light and shadow falling on it (see Light) and its overall white balance.
- Face: it stays exactly as photographed, as in Image 1 and in the close-up: the same face shape, cheeks and jaw; the same eyes and eyelids, as narrow or as open as they are; the same eyebrows, nose, mouth and lips; the same skin with its texture; the same expression.
- Do not open or enlarge the eyes. Do not add catchlights or highlights that are not in the photo. Do not change the smile, and do not open or close the mouth. Do not smooth or retouch the skin. Do not slim, lengthen or reshape the face. Do not make the person look younger or more polished.[|
- If a hand, hair or an object covers part of the face, it stays there; do not draw what it hides.]
- Hair: the same hair as photographed: the same bangs, covering what they cover in the photo, the same parting and volume, the same loose strands. If the person wears a hat or cap, it is exactly the same one, with nothing added on top of it.
- Head: the same angle, the same place and the same size as in Image 1, hair and hat included. Do not move, enlarge, shrink or straighten it.
- Clothes: the same garments as in Image 2, with the same colors, fabrics, collar, buttons, zippers and pockets: the same jacket, shirt, trousers and shoes, and the same glasses, scarf, gloves or bag if they wear any. If Image 2 does not show the legs or the shoes, add plain dark winter trousers and plain winter shoes that suit the rest.
- Build: the same build as in Image 2, neither slimmer nor heavier; the hands have the same skin tone as the face.
- Take only the person from Image 2. Leave out everything else it shows, for example other people, statues, vehicles, buildings, plants and the ground.
- If you are unsure about any detail of the person, copy the photo; do not invent.

Light: the person must look as if they were photographed in this scene. Light them the way this place lights them: the soft, cool light of the dusk sky from above and from the right, and the warm glow of the wall lantern from the upper left, with at most a gentle, soft side light. If the light on the head in Image 1 already fits, keep it; if it does not, relight it. Relighting changes only the light and shadow: the face, the features and the expression stay exactly as photographed. The face stays clear and not much darker than the scene; no hard shadow crosses the face; no flash look; skin is not deep orange.
- No spotlight, no strong side light, no rim light painted onto the person, no on-camera flash.
- The picture is exposed for the person: the face is clearly visible. The scene keeps its own brightness and colors.
- The outline sits cleanly in the scene: no halo, no glow, no pasted-on edge.

{SKIN}

Style: one real photograph taken on location: the person stays a real photograph of themselves, and the scene keeps its own look. Do not change the style of the scene.

Exactly one person, nobody else near them. Do not add any text, letters, logos or watermark.`,

    vintage: `Image 1 is our finished photo of a viewing terrace high above a snowy Hanseatic merchant town around the year 1500, at dusk, {PLACED} Image 4 is the same picture without the [head|piece] and the dummy: the empty scene.{OUTFITS}

Edit Image 1: make this one person sit on the low stone wall, as if they had been photographed there, and change their clothes as described below. [Keep the head that is already there, and replace the grey dummy with the person's own body in those clothes.|Keep the head, the hands and the position of both arms that are already there, and replace the grey dummy with the rest of the person's own body in those clothes.] The rest of the scene stays exactly as in Image 4.
- Pose: {POSE}
- Follow the dummy for the position, the size and the pose[: the seat, the knees, the hands and the shoes| of the lower body: the seat, the knees and the shoes] stay where the dummy has them.[| The dummy has no arms: they are in the piece above it.] The dummy is rough, so draw natural anatomy and natural clothes: [a neck that joins the head and the shoulders, real shoulders and sleeves|a waist that joins the upper body and the legs], hands with five fingers, wool clothes that fold the way they do on a sitting person. Nothing grey and no outline of the dummy may remain.[ The pose of the arms and hands in Image 2 does not count.|]
- Size: the head sets the size of the whole person. From the top of the head to the stone they sit on is a little less than a third of the picture's height. Do not draw the person or the head any bigger.
- [Inside the oval, keep only the person's head with the hair or hat and the neck.|Inside the piece, keep only the person; their modern clothes in it are replaced by the new ones.] Replace the photo's own background in the [oval|piece] completely with what is behind it in this scene, exactly as Image 4 shows it: the dusk sky, the sea on the horizon, the trees and the roofs, continuing without a break. No edge of the [oval|piece] may remain.{COMPLETE}
- The person really sits there: {CONTACT}
- Change nothing else: the red wall and its iron lantern, the low stone wall, the roofs, the round towers, the church spire, the ships, the sea and the sky stay in the same places, with the same colors and the same look. Do not move, crop or zoom the scene. The low stone wall keeps its exact height and shape: its top and its front edge run exactly where Image 4 shows them, from the red wall to the right edge of the picture. If the person does not fit, draw the body smaller; never lower or move the wall.

The person (the most important part): a real person who must stay themselves. Only the pose of the body and the clothes are new. The head is a photograph: do not redraw, improve or restyle it. The only things that may change on it are {TOPPED}the light and shadow falling on it (see Light) and its overall white balance.
- Face: it stays exactly as photographed, as in Image 1 and in the close-up: the same face shape, cheeks and jaw; the same eyes and eyelids, as narrow or as open as they are; the same eyebrows, nose, mouth and lips; the same skin with its texture; the same expression.
- Do not open or enlarge the eyes. Do not add catchlights or highlights that are not in the photo. Do not change the smile, and do not open or close the mouth. Do not smooth or retouch the skin. Do not slim, lengthen or reshape the face. Do not make the person look younger or more polished.[|
- If a hand, hair or an object covers part of the face, it stays there; do not draw what it hides.]
- Hair: the same hair as photographed: the same bangs, covering what they cover in the photo, the same parting and volume, the same loose strands. {HATS}
- Head: the same angle, the same place and the same size as in Image 1, {CROWN}. Do not move, enlarge, shrink or straighten it.
- Glasses: if the person wears glasses, they keep the same glasses.
- Build: the same build as in Image 2, neither slimmer nor heavier; the hands have the same skin tone as the face.
- Take only the person from Image 2. Leave out everything else it shows, for example other people, statues, vehicles, buildings, plants and the ground.
- If you are unsure about any detail of the person, copy the photo; do not invent.

Clothes: the person wears {DRESS} that look worn and lived in, not a costume party.
{CLOTHES}
- The new clothes follow the sitting body and fall in natural folds over the seat and the legs; both boots or shoes can be seen. They do not cover any part of the face{OVER}. [The sleeves end at the wrists; both hands are bare and empty.|The new sleeves lie on the same arms as the sleeves in the piece and reach just as far: where a cuff touches the hand in the photo, the new cuff touches that hand too, and no bare wrist is added. Both hands are bare and empty.]
No zippers, hoodies, puffer jackets, jeans, T-shirts, sneakers, backpacks, modern bags, phones or other modern items.

Light: the person must look as if they were photographed in this scene. Light them the way this place lights them: the soft, cool light of the dusk sky from above and from the right, and the warm glow of the candle in the iron lantern from the upper left, with at most a gentle, soft side light. If the light on the head in Image 1 already fits, keep it; if it does not, relight it. Relighting changes only the light and shadow: the face, the features and the expression stay exactly as photographed. The face stays clear and not much darker than the scene; no hard shadow crosses the face; no flash look; skin is not deep orange.
- No spotlight, no strong side light, no rim light painted onto the person, no on-camera flash.
- The picture is exposed for the person: the face is clearly visible. The scene keeps its own brightness and colors.
- The outline sits cleanly in the scene: no halo, no glow, no pasted-on edge.

{SKIN}

Style: a real photograph taken on location, with natural, neutral colors and a clean exposure; the person stays a real photograph of themselves, and the scene keeps its own look. Do not add film grain, faded colors, a vignette, a color cast or any old-photo effect; the old-film look is added afterwards.

Exactly one person, nobody else near them. Do not add any text, letters, logos or watermark.`,

    anime: `Image 1 is our finished picture: a hand-painted background of a viewing terrace high above a snowy medieval town at Christmas, at blue hour, from one frame of a hand-drawn Japanese animated feature film, {PLACED} Image 4 is the same picture without the [head|piece] and the dummy: the empty scene.

Edit Image 1: redraw this person as an animated character who sits on the low stone wall, drawn by hand into this frame in the same style as the painting. The character's [head takes the place of the head in the oval, and the character's body, in the person's own clothes, takes the place of the grey dummy.|head, arms and upper body take the place of the ones in the piece, and the character's legs, in the person's own clothes, take the place of the grey dummy.] The rest of the painting stays exactly as in Image 4.
- Pose: {POSE}
- Follow the dummy for the position, the size and the pose[: the seat, the knees, the hands and the shoes| of the lower body: the seat, the knees and the shoes] stay where the dummy has them.[| The dummy has no arms: they are in the piece above it.] The dummy is rough, so draw natural anatomy and natural clothes: [a neck that joins the head and the shoulders, real shoulders and sleeves|a waist that joins the upper body and the legs], hands with five fingers, trousers and a jacket that fold the way they do on a sitting person. Nothing grey and no outline of the dummy may remain.[ The pose of the arms and hands in Image 2 does not count.|]
- Size: the head sets the size of the whole person. From the top of the head to the stone they sit on is a little less than a third of the picture's height. Do not draw the person or the head any bigger.
- Inside the [oval|piece], replace the photo's own background completely with the painting behind it, exactly as Image 4 shows it: the dusk sky with its clouds, the sea on the horizon, the trees and the roofs, continuing without a break. No edge of the [oval|piece] may remain.{COMPLETE}
- The person really sits there: {CONTACT}
- Change nothing else: the coral-red wall and its lantern, the low stone wall, the roofs, the round towers, the church spire, the sea, the clouds and the sky stay in the same places, with the same colors and the same brush strokes. Do not move, crop or zoom the scene. The low stone wall keeps its exact height and shape: its top and its front edge run exactly where Image 4 shows them, from the red wall to the right edge of the picture. If the person does not fit, draw the body smaller; never lower or move the wall.

The person (the most important part): they become an animated character, but everyone who knows them must recognize them at first glance. Draw them from the head in Image 1, from the close-up and from Image 2, not from a typical character:
- Face: the same face shape and width, cheeks and jaw; the same eye shape, with eyes the same size relative to the face, as narrow or as open as they are; the same eyebrows, nose and mouth; the same expression: the same smile, and a mouth that is open stays open.[|
- If a hand, hair or an object covers part of the face, it stays there; do not draw what it hides.]
- Do not enlarge the eyes, shrink the chin or nose, slim the face, or make the person look younger or cuter. No big shiny eyes, no chibi. The person is small in this wide frame, so draw the face with a few fine, simple lines, as in a wide shot of such a film: small, plain, dark eyes as narrow as in the close-up.
- Real proportions, not cartoon proportions: draw the head, hair and hat included, inside the outline it has in Image 1, and no bigger; the same for the hands and the shoulders.
- Hair: the same style, bangs, parting, length and color. If the person wears a hat or cap, it is exactly the same one, with nothing added on top of it.
- Glasses only if the person wears them, with the same frame shape and color.
- The same skin tone, age and build.
- Clothes: the same garments, patterns and colors as in Image 2, simplified into the drawing style. If Image 2 does not show the legs or the shoes, add plain dark winter trousers and plain winter shoes that suit the rest.
- Take only the person from Image 2. Leave out everything else it shows, for example other people, statues, vehicles, buildings, plants and the ground.

Light: soft, even evening light over the whole figure, the same at the edges as in the middle: slightly warm on the face and hands, slightly cool in the shadows; the face clearly visible. The lantern on the wall and the lights of the town are too weak to reach the person. If the photo was taken in hard sunlight or with a flash, do not copy its bright and dark patches on the face, the neck and the hands; draw the skin evenly lit, with one soft shadow tone under the chin and beside the nose. No orange or yellow light along the outline, no rim light, no backlight, no glow, no halo, no light-colored border around the hair, the hat, the clothes or the hands. The outer edge of the figure is the same thin dark line as the rest of the drawing, and the painting begins directly behind it.

Style: the person is drawn by hand in the same style as the painting, not a photo pasted onto a painting.
- People: clean, confident, thin line art that fits the size of the figures; soft flat cel shading with one shadow tone and a few simple highlights; no photographic skin, hair or fabric texture.
- The painting keeps its own style and colors.

Exactly one person, nobody else near them. Do not add any text, letters, logos or watermark.`
  };

  // 頭的中心在畫面高的哪裡（0 是上緣）→ 怎麼寫
  function headWhere(h) {
    return h < 0.2 ? 'near the top of the picture' : h < 0.35 ? 'in the upper third of the picture' : h < 0.45 ? 'a little above the middle of the picture'
      : h < 0.57 ? 'at about half the height of the picture' : h < 0.72 ? 'a little below the middle of the picture' : 'in the lower third of the picture';
  }
  // 人佔畫面高的比例 → 怎麼寫（後面接 of the picture's height）
  function figureShare(f) {
    return f < 0.3 ? 'about a quarter' : f < 0.4 ? 'a little more than a third' : f < 0.5 ? 'a little less than half' : f < 0.6 ? 'a little more than half'
      : f < 0.7 ? 'about two thirds' : f < 0.8 ? 'about three quarters' : 'most';
  }

  function ordinal(n) {
    var t = n % 100;
    if (t >= 11 && t <= 13) return n + 'th';
    return n + (['th', 'st', 'nd', 'rd'][n % 10] || 'th');
  }

  function facesSentence(n) {
    if (n === 1) return "Image 3 is an enlarged close-up of the person's face, cut from the same photo and only brightened.";
    if (n === 2) return 'Image 3 and Image 4 are enlarged close-ups of their faces, left and right, cut from the same photo and only brightened.';
    return 'Image 3 to Image ' + (n + 2) + ' are enlarged close-ups of their faces, in order from left to right, cut from the same photo and only brightened.';
  }

  function has(o, k) { return Object.prototype.hasOwnProperty.call(o, k); }

  /* 產圖的提示詞。style：real／vintage／anime；n：人數（1～6）。
     opts.place：hall／street／room／lane／gate，或 hill（坐著的獨照）；opts.frame：構圖（photo-bg.js 的 frameOf()：full、head、figure、headPx、edges；
     hill 用 photo-sit.js 的 frameOf()，多 sit、pose、arms）。
     opts.clothes：中世紀時每人一套（CLOTHES 的鍵，由左到右；戴頭飾的後面加「+」，見 wearKey）；opts.outfits：一起送的衣服的圖（outfitsOf(clothes)，接在其他的圖後面；沒有就用文字）；
     opts.skin：有值（勾了膚色校正）就加膚色句；
     opts.fixes：重拍時加的修正句（只能來自固定清單）。 */
  function shootPrompt(style, n, opts) {
    opts = opts || {};
    if (!has(TEMPLATES, style)) throw new Error('unknown style');
    if (!(n >= 1 && n <= 6) || n !== Math.floor(n)) throw new Error('bad people count');
    if (opts.place === SIT_PLACE) return sitPrompt(style, n, opts);
    if (!has(PLACES, opts.place)) throw new Error('unknown place');
    var P = PLACES[opts.place], W = P[style], F = opts.frame;
    if (!F || F.sit || typeof F.full !== 'boolean' || !(F.headPx > 0) || (F.full && !(F.head > 0 && F.figure > 0))) throw new Error('bad frame');
    var framing = F.full
      ? FRAMING.full[style].split('{WHERE}').join(headWhere(F.head)).split('{SHARE}').join(figureShare(F.figure)).split('{GROUND}').join((FRAMING.ground[P.kind] || FRAMING.ground.square)[style])
      : FRAMING.cut;
    framing = framing.split('{ON}').join(FRAMING.on[P.kind][F.full ? 'full' : 'cut']);
    var cl = opts.clothes || [], worn = style === 'vintage' ? clothesFill(n, cl, F.full ? 'full' : 'cut', opts.outfits) : { OUTFITS: '', CLOTHES: '' };
    var fill = {
      SCENE: W.scene, THINGS: W.things, LIGHT: W.light, PLACE: P.kind, FAR: P.far, PEOPLE: peopleWord(n), FACES: facesSentence(n),
      FRAMING: framing, COMPLETE: F.edges ? COMPLETE : '', DRESS: dressOf(cl), OUTFITS: worn.OUTFITS, CLOTHES: worn.CLOTHES, FACE_SIZE: F.headPx < SMALL_HEAD ? FACE_SIZE.small : FACE_SIZE.large
    };
    return finishPrompt(TEMPLATES[style], Object.assign(hatFill(n, cl, false), fill), n > 1, opts);
  }
  // 膚色句、填空、二選一、修正句。second：二選一取後面那個
  function finishPrompt(text, fill, second, opts) {
    var out = text.split('\n\n{SKIN}').join(opts.skin ? '\n\n' + SKIN_SENTENCE : '');
    Object.keys(fill).forEach(function (k) { out = out.split('{' + k + '}').join(fill[k]); });
    out = out.replace(/\[([^\[\]|]*)\|([^\[\]|]*)\]/g, function (m, a, b) { return second ? b : a; });
    if (/[{}\[\]|]/.test(out)) throw new Error('unfilled field');
    var fixes = opts.fixes || [];
    if (fixes.length) out += '\n\nCorrections. The previous attempt got these wrong; this time:\n' + fixes.map(function (f) { return '- ' + f; }).join('\n');
    return out;
  }
  // 鐘樓坡：一個人。opts.frame.pose：side／front；opts.frame.arms：臉被手擋到（只有面向鏡頭）
  var SIT_PLACE = 'hill';
  function sitPrompt(style, n, opts) {
    var F = opts.frame, cl = opts.clothes || [];
    if (n !== 1) throw new Error('bad people count');
    if (!F || !F.sit || !has(SIT.contact, F.pose) || (F.arms && F.pose !== 'front')) throw new Error('bad frame');
    var worn = style === 'vintage' ? clothesFill(1, cl, 'sit', opts.outfits) : { OUTFITS: '', CLOTHES: '' };
    return finishPrompt(SIT_TEMPLATES[style], Object.assign(hatFill(1, cl, true), {
      PLACED: F.arms ? SIT.placed.arms : SIT.placed.head, POSE: F.arms ? SIT.pose.arms : SIT.pose[F.pose], CONTACT: SIT.contact[F.pose][style],
      COMPLETE: F.edges ? SIT.complete : '', DRESS: dressOf(cl), OUTFITS: worn.OUTFITS, CLOTHES: worn.CLOTHES
    }), !!F.arms, opts);
  }

  // ---------- 檢查員（Claude） ----------
  var HAIKU = 'claude-haiku-5-5';
  var OPUS = 'claude-opus-5-5';

  // 每個檢查員都帶的說明
  var SYSTEM = [
    "You are doing quality control for a photo tool used at an office Christmas party. The tool places a real photo of one or more people into a prepared Christmas scene: a snowy market square, an old-town square, lane or gate, a living room, or a viewing terrace above the town. An image model then removes the photo's own background and makes the people part of the scene (on the terrace it draws the person sitting on a low stone wall), and the prepared scene is put back around them. In the photographic styles, each face is then pasted back from the original photo, so that faces stay exactly as photographed. The result is a keepsake picture for the people in it.",
    'You check one aspect of one picture. People are referred to by position only: person 1 is the leftmost person in the picture, person 2 is the next one to the right, and so on. Do not identify anyone and do not guess who they are.',
    'Report only what is actually visible in the images. Most pictures are fine, and a false alarm costs a paid retake, so do not report a problem you are not reasonably sure about. Mark an issue as serious only if someone looking at the picture at normal size would notice it right away, or if it spoils the picture as a keepsake. Things that show only on close inspection are not serious.',
    'Answer in the requested format. "issues" lists the problems you found, and is empty when there are none. In each issue, "code" is the closest item from the list you are given, "person" is the position number of the person concerned (0 when the issue is about the whole picture), "serious" is true or false, and "note" is one short sentence saying what is visible and where. "score" is your overall rating of this aspect, a whole number from 0 (unusable) to 5 (no problem at all). "summary" is one short sentence.'
  ].join('\n\n');

  /* 放大檢查（zoom）自己的說明，不用上面那份：照考過的那一版寫（research/page-rehearsal-2026-12-13/exam-zoom.py）。
     「嚴重」的意思不變：整張照片照平常的大小看，看得出來的才算。 */
  var ZOOM_SYSTEM = [
    'You take the careful last look at a picture made by a photo tool for an office Christmas party. The tool puts a real photo of one or more people into a prepared Christmas scene, and an image model draws the scene around them. Image models make drawing mistakes, large and small, and the people will keep this picture.',
    'People are referred to by position only: person 1 is the leftmost person in the picture, person 2 is the next one to the right, and so on. Do not identify anyone and do not guess who they are.',
    'Answer in the requested format and fill it in from top to bottom: first the notes, then the judgment. "issues" lists the mistakes you can point to, and is empty when there are none. In each issue, "code" is the closest item from the list you are given, "person" is the position number of the person concerned (0 when it belongs to nobody), and "serious" is true when someone would notice the mistake in the whole picture at normal size, and false for a small mistake that shows only in the enlarged images; report both kinds. "note" says what is wrong and where, in one sentence. "score" is your overall rating, a whole number from 0 (unusable) to 5 (no mistake at all). "summary" is one short sentence.'
  ].join('\n\n');

  // 問題代碼（固定清單；小寫加底線）與給主辦人看的中文
  var ISSUES = {
    extra_person: '多了人', missing_person: '少了人', person_moved: '人被移動', person_resized: '人被放大或縮小',
    pose_changed: '姿勢不對', hands_wrong: '手不對', head_too_big: '頭偏大', head_too_small: '頭偏小',
    body_reshaped: '身材變了', clothes_changed: '衣服變了', modern_clothes_left: '留著現代的衣物', hair_covered: '頭髮被蓋住',
    photo_left: '原照的背景沒清乾淨', floating: '人浮在空中', light_mismatch: '光不合',
    faces_too_dark: '臉太暗', orange_cast: '膚色偏橘', cutout_halo: '人的邊緣有一圈', text_or_logo: '有文字或標誌',
    malformed_object: '有畸形的東西', extra_figure_near: '人旁邊多了東西', not_photographic: '不像照片', style_mixed: '人和背景畫法不一致',
    edge_visible: '接縫看得出來', tone_mismatch: '臉和脖子顏色接不上', sharpness_mismatch: '臉和周圍清楚程度不一樣',
    doubled_features: '五官或輪廓重疊', face_shifted: '臉沒對準頭', face_size_off: '臉和頭大小不合',
    hair_differs: '髮型不一樣', glasses_differ: '眼鏡不一樣', face_shape_differs: '臉型不一樣', eyes_enlarged: '眼睛變大',
    eyes_differ: '眼睛或眉毛不一樣', nose_mouth_differ: '鼻子或嘴不一樣', expression_differs: '表情不一樣',
    looks_younger: '看起來變年輕', skin_tone_differs: '膚色不一樣',
    extra_at_head: '頭上多了東西', missing_at_head: '頭缺了一塊', feet_wrong: '腳不對', leftover_near: '旁邊有多餘的東西', other: '其他'
  };

  function peopleWord(n) { return n === 1 ? 'one person' : n + ' people'; }
  function faceList(n, first) {
    // 「Image 3 is person 1, Image 4 is person 2」這種句子
    var a = [];
    for (var i = 0; i < n; i++) a.push('Image ' + (first + i) + ' is person ' + (i + 1));
    return a.join(', ');
  }
  function sceneWord(ctx) { return ctx.style === 'anime' ? 'hand-painted Christmas scene' : 'Christmas scene'; }
  // 中世紀：每位應該穿什麼（ctx.clothes 由左到右），寫成一人一行；沒有給就是空字串
  function wornList(ctx) {
    var cl = ctx.clothes || [], F = ctx.frame;
    if (ctx.style !== 'vintage' || cl.length !== ctx.n) return '';
    return cl.map(function (k, i) { return '  Person ' + (i + 1) + ': ' + wornText(k, !!(F.sit || F.full)); }).join('\n');
  }
  // 這一張有沒有人戴新的頭飾
  function hatted(ctx) { return ctx.style === 'vintage' && (ctx.clothes || []).length === ctx.n && anyHat(ctx.clothes); }
  // 每個要看頭的檢查員都先說一聲：頭飾是故意加的，誰戴哪一種；沒有人戴就是空字串
  function newHats(ctx) {
    if (!hatted(ctx)) return '';
    var look = function (k) { return HEADWEAR[baseOf(k)].look; };
    if (ctx.n === 1) return ' New headwear was put on top of the hair on purpose: ' + look(ctx.clothes[0]) + '.';
    return ' New headwear was put on top of the hair on purpose: ' + ctx.clothes.map(function (k, i) { return hatOn(k) ? 'person ' + (i + 1) + ', ' + look(k) : ''; }).filter(Boolean).join('; ') + '.' + (ctx.clothes.every(hatOn) ? '' : ' Nobody else got any.');
  }
  // 人物檢查員的衣服那一條（中世紀）：衣服是故意換的；換成的那一套對不對，只報一眼看得出來的
  function vintageClothes(ctx, gone) {
    var list = wornList(ctx);
    return '- Clothes: the clothes were replaced on purpose with historical winter dress, so different clothes are expected' + gone + '. '
      + (list ? 'This is what each person is supposed to wear now:\n' + list + '\n  Report clothes_changed only when someone clearly wears something else: another kind of garment, another main color, or the clothes of another person in this list. Folds, small differences in trims, buttons, belts or jewelry, and parts that are hidden or outside the picture are fine. Apart from that, report' : 'Report')
      + ' only modern items that were left over (zippers, hoodies, jeans, sneakers, modern bags), or '
      + (hatted(ctx) ? 'hair_covered when someone wears new headwear that this list does not give them, or when the new headwear comes down over the forehead, the bangs or the hair beside the face that is visible in Image 1. The listed headwear covers the top of the hair on purpose.'
        : 'a new hat, hood or scarf that covers hair that is visible in Image 1.');
  }
  // 坐姿：動手前的那張圖長什麼樣子
  function dummyWord(ctx) {
    return 'with only ' + (ctx.frame.arms ? 'the head, the shoulders and the arms' : 'the head') + ' of one person, cut out of a real photo, and a plain grey dummy that marked where and how the person was to sit';
  }
  function sitPersonText(ctx) {
    var F = ctx.frame, seen = ' What Image 3 does not show was added on purpose, for example trousers and shoes.';
    var a = [
      'Image 1 shows a prepared ' + sceneWord(ctx) + ' before the work, ' + dummyWord(ctx) + '. Image 2 is the same part of the finished picture: the image model drew the body on purpose, sitting on the low stone wall' + (ctx.style === 'anime' ? ', and redrew the whole person as a hand-drawn animation character, so the drawing style itself is expected' : '') + '. Image 3 is the original photo of the person.',
      'Check the people by comparing Image 2 with the other two images:',
      '- Count: exactly one person in the foreground, nobody added. The grey dummy is supposed to be gone.',
      '- Position and size: the head is at about the same place and about the same size as in Image 1, and the body is where the dummy was.',
      '- Pose: the person sits on the low stone wall the way the dummy did, ' + (F.pose === 'side' ? 'sideways, with the knees up and both shoes on top of the wall' : 'facing the camera, with the lower legs hanging down in front of the wall') + '. The pose in Image 3 does not count' + (F.arms ? ', except for the arms and hands: they stay as in Image 1' : '') + '.',
      '- Hands and limbs: two arms, two hands and two legs, each hand joined to its own arm. Hands look normal.',
      '- Proportions: the head and the body fit together as on a real sitting adult. A head that is clearly too big or too small for the body is a problem, and so is a body that looks stretched, shortened, or clearly slimmer or heavier than in Image 3.' + (hatted(ctx) ? ' Judge the head without the new headwear.' : ''),
      ctx.style === 'vintage'
        ? vintageClothes(ctx, '')
        : ctx.style === 'anime'
          ? '- Clothes: the same garments, patterns and colors as in Image 3, simplified into the drawing style.' + seen
          : '- Clothes: the same clothes as in Image 3: the same garments and colors, and the same glasses.' + seen
    ];
    if (F.edges) a.push('- The edge of the photo may cut off part of the hair or the hat in Image 1. In Image 2 that part was completed on purpose, which is not a problem if it looks natural.');
    a.push('Do not judge the background, the light or the faces here; other checks cover those.');
    return a.join('\n');
  }

  /* 放大檢查的問題。先寫下頭的輪廓、每一隻手、每一隻袖子，再拿自己寫的比對：沒有這一步時，手多一隻、帽子多一截都沒人說。12/13 用同款模型考：
     六張有毛病的，原本的檢查員說中一張；這樣問，七張有毛病的都說中（毛球那張說「小」），十張乾淨的沒有一張說嚴重。一個人三張頭，接著上半身三張、腿和腳兩張，鐘樓坡再加原照。 */
  function zoomText(ctx) {
    var n = ctx.n, F = ctx.frame, one = n === 1, sit = !!F.sit, T = 3 * n, who = [], a;
    var before = 'Image ' + (sit ? T + 6 : T + 1), done = F.full ? 'Images ' + (T + 2) + ' and ' + (T + 4) : 'Image ' + (T + 2);
    for (var i = 0; i < n; i++) who.push('Images ' + (3 * i + 1) + ', ' + (3 * i + 2) + ' and ' + (3 * i + 3) + ' are person ' + (i + 1));
    a = [one
      ? 'Images 1, 2 and 3 show the same spot around the head, strongly enlarged: Image 1 is the photo placed on the scene before the work, Image 2 is the finished picture, Image 3 is the empty scene.'
      : 'Each head comes in three strongly enlarged images of the same spot: first the photo placed on the scene before the work, then the finished picture, then the empty scene. ' + who.join('; ') + '. Neighbors can be partly visible in them.',
    'Images ' + (T + 1) + ', ' + (T + 2) + ' and ' + (T + 3) + ' show the upper ' + (one ? 'body' : 'bodies of everyone') + ' the same way: before, finished, empty scene.'];
    a.push(F.full ? 'Images ' + (T + 4) + ' and ' + (T + 5) + ' show the legs and feet: finished, empty scene.' : 'The bottom edge of the picture cuts the ' + (one ? 'person' : 'people') + ' off on purpose.');
    if (sit) a.push('The person was made to sit on a low stone wall: before the work only ' + (F.arms ? 'the head, the shoulders and the arms' : 'the head') + ' came from the photo, and the plain grey figure only marks where the body was to go. Image ' + (T + 6) + ' is the original photo of the person, in another pose on purpose.');
    if (F.edges) a.push('The edge of the photo may cut off part of ' + (sit ? 'the hair or the hat' : 'a shoulder, an arm or the hair') + ' before the work. In the finished picture that part was completed on purpose.');
    if (ctx.style === 'vintage') a.push('The clothes were replaced on purpose with historical winter dress, and bags, backpacks and phones are supposed to be gone.' + newHats(ctx));
    a.push(ctx.style === 'anime' ? 'The ' + (one ? 'person was' : 'people were') + ' redrawn on purpose as ' + (one ? 'a hand-drawn animation character' : 'hand-drawn animation characters') + '.' : 'The face' + (one ? ' comes' : 's come') + ' from the real photo.');
    return [
      a.join(' '),
      'First write down what you see, one item at a time, before you judge anything. Keep every note short. "people" has one entry for each person' + (one ? '' : ', person 1 first') + ':',
      '- "head_outline": follow the outline of the hair or hat from one side over the top to the other side, first before the work, then in the finished picture. Name everything that sits on or sticks out of that outline in the finished picture and is neither part of the hair or hat before the work nor part of the empty scene, and every part of the head that is missing.' + (hatted(ctx) ? ' The new headwear and its own ornaments belong there: name what is not part of it, a second hat, and a part of it that is missing or broken.' : ''),
      '- "hands_photo": one entry for every hand of the person in ' + before + '. A closed fist is a hand, and so is a hand partly hidden behind the other one' + (one ? '' : ' or behind someone else') + '.',
      '- "hands_finished": one entry for every hand of the person in ' + done + ', counted the same way: where it is, and which wrist and sleeve it joins. Follow each arm from the shoulder down. Write "none" when a hand joins no wrist of its own.',
      '- "sleeves": one entry for each of the two sleeves in the finished picture: which hand comes out of it, or "empty".',
      '- "feet": the shoes or feet in the finished picture, or "not in the picture".',
      '- "skin": the color and brightness of the face next to the neck, the ears and the hands of the same person in the finished picture.',
      'Then "beside": anything or anyone near the ' + (one ? 'person' : 'people') + ' in the finished images that is neither part of them nor in the empty scene. Compare with the empty scene before you name it.',
      'Then compare your own notes: the number of hands of ' + (one ? 'the' : 'each') + ' person must match' + (sit ? ' (a hand hidden in the photo may be visible now, but never more than two)' : '') + ', every hand needs its own wrist and sleeve, and no sleeve may be empty unless the hand is in a pocket or behind something. List the mistakes you can point to in "issues".',
      'What the codes mean: ' + CHECKERS.zoom.codes.map(function (c) { return c + ' = ' + ((hatted(ctx) && MEANING_HATS[c]) || MEANING[c]); }).join('; ') + '.'
    ].join('\n');
  }

  /* 每個檢查員：用哪個模型、思考深度、回答的上限、可用的問題代碼、要送哪些圖、問什麼。
     放大檢查另有自己的說明（system）與等待的上限（timeoutMs，不重試）：圖多、要寫的多，別的檢查員的 40 秒不夠。
     images(ctx) 回傳圖的代號（由流程圖換成實際的圖）：
       sent、people、empty＝人的周圍放大的三張，框與倍數都一樣：合成圖（模型動手前）、成品、空的標準背景；
       result＝整張成品；face:k＝成品裡第 k 位的頭（放大）；closeup:k＝原照第 k 位的特寫；body＝原照裡的整個人（只有鐘樓坡有）；
       zhead:k:*、ztop:*、zlow:*＝放大檢查的頭、上半身、腿和腳（photo-bg.js 的 closer，* 是 sent、people、empty）。
     成品都是套舊底片色調之前的樣子。
     鐘樓坡（ctx.frame.sit）的合成圖只有原照的頭和灰色假人，身體是模型照假人的坐姿畫的，所以人物、場景、複查另有一套問法。
     ctx：{ style, n, frame（構圖，同 shootPrompt）, clothes（中世紀每位穿哪一套，由左到右）, pasted: [每位的臉有沒有貼回], zoom: false＝這次不做放大檢查, flags: [複查用] } */
  var CHECKERS = {
    person: {
      zh: '人物', model: HAIKU, effort: 'low', maxTokens: 2000,
      codes: ['extra_person', 'missing_person', 'person_moved', 'person_resized', 'pose_changed', 'hands_wrong',
        'head_too_big', 'head_too_small', 'body_reshaped', 'clothes_changed', 'modern_clothes_left', 'hair_covered', 'other'],
      images: function (ctx) { return ctx.frame.sit ? ['sent', 'people', 'body'] : ['sent', 'people']; },
      text: function (ctx) {
        if (ctx.frame.sit) return sitPersonText(ctx);
        var clothes = ctx.style === 'vintage'
          ? vintageClothes(ctx, ', and bags, backpacks and phones are supposed to be gone')
          : ctx.style === 'anime'
            ? '- Clothes: the same garments, patterns and colors as in Image 1, simplified into the drawing style.'
            : '- Clothes: the same clothes as in Image 1: the same garments and colors, glasses, bags and shoes.';
        var what = ctx.style === 'anime'
          ? 'Image 2 is the same part of the finished picture: the people were redrawn on purpose as hand-drawn animation characters, so the drawing style itself is expected.'
          : "Image 2 is the same part of the finished picture. Only the photo's own background" + (ctx.style === 'vintage' ? ' and the clothes were' : ' was') + ' supposed to change.';
        var a = [
          'Image 1 shows the original photo of ' + peopleWord(ctx.n) + ', scaled and brightened, pasted as a rectangle onto a prepared ' + sceneWord(ctx) + '. ' + what,
          'Check the people by comparing Image 2 with Image 1:',
          "- Count: exactly " + peopleWord(ctx.n) + " in the foreground, nobody added and nobody missing. Other people in the photo's own background are supposed to be gone. Small blurred passers-by far in the background of the scene are fine.",
          '- Position and size: each person is at about the same place and about the same size as in Image 1.',
          '- Pose and hands: the same pose, with arms and hands where they were. Hands look normal, and there are no extra or missing limbs.',
          '- Proportions: each head is the same size relative to the body as in Image 1. A head that became clearly bigger or smaller is a problem. Bodies are not stretched, slimmed or shortened.' + (hatted(ctx) ? ' Judge the heads without the new headwear.' : ''),
          clothes
        ];
        if (!ctx.frame.full) a.push('- The bottom edge of the picture cuts the people off in both images. That is intended and not a problem.');
        if (ctx.frame.edges) a.push("- The edge of the photo may cut off part of a shoulder, an arm or the hair in Image 1. In Image 2 that part was completed on purpose, which is not a problem if it looks natural.");
        a.push('Do not judge the background, the light or the faces here; other checks cover those.');
        return a.join('\n');
      }
    },

    scene: {
      zh: '場景', model: HAIKU, effort: 'low', maxTokens: 2000,
      codes: ['photo_left', 'floating', 'light_mismatch', 'faces_too_dark', 'orange_cast', 'cutout_halo',
        'text_or_logo', 'malformed_object', 'extra_figure_near', 'not_photographic', 'style_mixed', 'other'],
      images: function () { return ['result', 'people', 'empty', 'sent']; },
      text: function (ctx) {
        var sit = !!ctx.frame.sit;
        var style = ctx.style === 'anime'
          ? '- Style: the people are drawn by hand in the same style as the background; people that look like photos pasted onto a painting are a problem.'
          : '- Style: it looks like one real photograph taken on location. People that look painted or rendered are a problem.';
        var ground = sit
          ? '- Seat: the person really sits on the low stone wall, with a soft contact shadow on the stone. ' + (ctx.frame.pose === 'side' ? 'The shoes stand on top of the wall.' : 'The lower legs hang down in front of the wall, so the shoes are meant to be above the ground.') + ' The person does not float above the wall or sink into it, and is not cut off in an unnatural way.'
          : ctx.frame.full
          ? '- Ground: the people stand on the ground of the scene with a shadow under their shoes. Nobody floats, sinks into the ground or is cut off in an unnatural way.'
          : '- Ground: the bottom edge of the picture cuts the people off on purpose, so no feet are expected.';
        return [
          'Image 1 is the finished picture: ' + peopleWord(ctx.n) + ' in a prepared ' + sceneWord(ctx) + '. Image 2 is the part of it around the people, enlarged. Image 3 is the same part of the scene without the people. Image 4 is the same part before the work, ' + (sit ? dummyWord(ctx) : 'when the original photo was still a rectangle pasted onto the scene') + '; it is for reference only.',
          'Check the place in Image 1 and in Image 2, and how the people sit in it:',
          sit ? "- Cleared background: around the person, Image 2 shows the same scene as Image 3. Parts of the photo's own background that are still there (as seen around the head in Image 4) are a problem, and so are a visible edge of the cut-out and grey parts of the dummy. Snow that was swept away or pressed flat where the person sits is intended."
            : "- Cleared background: around the people, Image 2 shows the same scene as Image 3. Parts of the photo's own background that are still there (its ground, walls, water, vehicles or other people, as seen in Image 4) are a problem, and so is a visible edge of the rectangle.",
          ground,
          '- Light: the people and the place look like one picture, with similar brightness and color temperature. Faces are not much darker than the scene and not strongly orange. There is no spotlight or flash look, and no bright or dark outline around the people as if they were cut out and pasted in.',
          '- Stray content: no readable text, letters, logos or watermark, no clearly malformed object and no extra figure right next to the people. The scene itself was prepared beforehand and is not judged here: anything that Image 3 shows as well is not a problem, and neither is a print ' + (sit ? 'on the person\'s own clothes.' : 'that is already on someone\'s own clothes in Image 4.'),
          style,
          'Do not judge whether the people changed compared with the original photo; another check covers that.'
        ].join('\n');
      }
    },

    seam: {
      zh: '接縫', model: HAIKU, effort: 'low', maxTokens: 2000,
      codes: ['edge_visible', 'tone_mismatch', 'sharpness_mismatch', 'doubled_features', 'face_shifted', 'face_size_off', 'other'],
      // 只看有貼回的臉
      images: function (ctx) {
        var a = ['people'];
        ctx.pasted.forEach(function (p, i) { if (p) a.push('face:' + (i + 1)); });
        return a;
      },
      text: function (ctx) {
        var who = [], k = 2;
        ctx.pasted.forEach(function (p, i) { if (p) { who.push('Image ' + k + ' is person ' + (i + 1)); k++; } });
        return [
          'Image 1 is the part of the finished picture around the people, enlarged. In it, each face was pasted back from the original photo with a soft-edged oval that reaches roughly from the hairline to just under the chin; the hair, ears, neck and everything else around the oval were drawn by the image model.' + newHats(ctx) + ' The other images are strongly enlarged crops of the pasted heads: ' + who.join(', ') + '.',
          'Check each crop for signs of the paste:',
          '- Edge: no visible oval outline or ring, and no abrupt change of sharpness or grain where the pasted area meets the rest of the head. A crop that is soft all over is only enlarged and is not a problem.',
          '- Skin tone: the face has about the same color and brightness as the neck, ears and hands of the same person.',
          '- Fit: the face sits correctly on the head. There is no doubled jawline, chin, eyebrow or hairline, and no second set of features showing at the edge. The face is not shifted or rotated against the head, neck and shoulders.',
          '- Size: the face is not too big or too small for the head it sits on.'
        ].concat(hatted(ctx) ? ['- Headwear: its lower edge is complete; the pasted oval does not cut into it.'] : [], [
          'Do not judge the background or whether the person looks like themselves; the pasted face is the real one.'
        ]).join('\n');
      }
    },

    likeness: {
      zh: '像不像', model: OPUS, effort: 'medium', maxTokens: 4000,
      codes: ['hair_differs', 'glasses_differ', 'face_shape_differs', 'eyes_enlarged', 'eyes_differ', 'nose_mouth_differ',
        'expression_differs', 'looks_younger', 'skin_tone_differs', 'other'],
      // 只看沒貼回的臉：每位兩張（原照的特寫、成品裡的頭）
      images: function (ctx) {
        var a = [];
        ctx.pasted.forEach(function (p, i) { if (!p) { a.push('closeup:' + (i + 1)); a.push('face:' + (i + 1)); } });
        return a;
      },
      text: function (ctx) {
        var who = [], k = 1;
        ctx.pasted.forEach(function (p, i) {
          if (!p) { who.push('Image ' + k + ' is a close-up of person ' + (i + 1) + ' from the original photo and Image ' + (k + 1) + ' is the same head in the finished picture'); k += 2; }
        });
        var drawn = ctx.style === 'anime'
          ? 'In the finished picture the people were redrawn on purpose as hand-drawn animation characters, so line art and flat shading are expected and are not differences.'
            + (ctx.frame.headPx < SMALL_HEAD ? ' They are small in the picture, so their faces were drawn with few, simple lines and the crops are strongly enlarged: missing fine detail is not a difference.' : '')
          : 'In the finished picture these faces were drawn by the image model instead of being pasted back from the photo.'
            + (hatted(ctx) ? newHats(ctx) + ' The top of the hair that it covers is not a difference.' : '');
        return [
          'The images come in pairs: ' + who.join('; ') + '. ' + drawn,
          'The goal is that friends would recognize each person at first glance. For each pair, compare the visible features one by one and report where the finished picture differs from the photo. Describe features only; do not say or guess who anyone is.',
          '- Hair: style, bangs, parting, length and color.',
          '- Glasses: worn or not, frame shape and color.',
          '- Face shape: width, cheeks, jaw and chin.',
          '- Eyes and eyebrows: shape, and size relative to the face. Eyes drawn larger than in the photo are a common fault.',
          '- Nose and mouth, and the expression: the same smile, mouth open or closed as in the photo.',
          '- Apparent age and skin tone.',
          'Small differences that would not stop a friend from recognizing the person are not serious.'
        ].join('\n');
      }
    },

    zoom: {
      zh: '放大檢查', model: OPUS, effort: 'medium', maxTokens: 8000, timeoutMs: 110000, system: ZOOM_SYSTEM,
      codes: ['extra_at_head', 'missing_at_head', 'hands_wrong', 'feet_wrong', 'leftover_near', 'tone_mismatch', 'other'],
      images: function (ctx) {
        var a = [];
        if (ctx.zoom === false) return a;
        for (var i = 1; i <= ctx.n; i++) a.push('zhead:' + i + ':sent', 'zhead:' + i + ':people', 'zhead:' + i + ':empty');
        a.push('ztop:sent', 'ztop:people', 'ztop:empty');
        if (ctx.frame.full) a.push('zlow:people', 'zlow:empty');
        if (ctx.frame.sit) a.push('body');
        return a;
      },
      text: zoomText
    },

    review: {
      zh: '複查', model: OPUS, effort: 'medium', maxTokens: 4000,
      codes: null,   // 複查可以用任何一個代碼
      images: function (ctx) {
        var a = ['sent', 'people', 'empty', 'result'].concat(ctx.frame.sit ? ['body'] : []);
        ctx.pasted.forEach(function (p, i) { a.push('face:' + (i + 1)); });
        return a;
      },
      text: function (ctx) {
        var flags = (ctx.flags || []).map(function (f) {
          return '- ' + f.code + (f.person ? ' (person ' + f.person + ')' : ' (whole picture)') + ', reported by the ' + f.checker + ' check';
        });
        var sit = !!ctx.frame.sit, first = sit ? 'Image 1 is the part of a prepared ' + sceneWord(ctx) + ' around the person before the work, ' + dummyWord(ctx) + '. The image model then drew the body on purpose.'
          : 'Image 1 is the original photo of ' + peopleWord(ctx.n) + ', scaled and brightened, pasted as a rectangle onto a prepared ' + sceneWord(ctx) + '.';
        var changed = ctx.style === 'vintage' ? ' The clothes were replaced on purpose with historical winter dress.' + newHats(ctx)
          : ctx.style === 'anime' ? ' The people were redrawn on purpose as hand-drawn animation characters.' : '';
        // 報的是衣服不對時才附上每位應該穿什麼
        var worn = (ctx.flags || []).some(function (f) { return f.code === 'clothes_changed'; }) ? wornList(ctx) : '';
        return [
          first + ' Image 2 is the same part of the finished picture, and Image 3 the same part of the scene without the people. Image 4 is the whole finished picture.' + (sit ? ' Image 5 is the original photo of the person.' : '') + ' The other images are enlarged crops of each head in the finished picture: ' + faceList(ctx.n, sit ? 6 : 5) + '.' + changed,
          'A quick first check reported the serious problems listed below. A retake costs money and time, so before one is ordered, look at the pictures yourself and decide for each reported problem whether it is really there and really serious.' + (ctx.frame.full ? '' : ' The bottom edge of the picture cuts the people off on purpose; that is not a problem.'),
          'Reported:',
          flags.join('\n'),
          'What each code means: ' + (ctx.flags || []).map(function (f) { return f.code; }).filter(function (c, i, arr) { return arr.indexOf(c) === i; }).map(function (c) { return c + ' = ' + ((ctx.style === 'vintage' && MEANING_VINTAGE[c]) || (hatted(ctx) && MEANING_HATS[c]) || (sit && MEANING_SIT[c]) || MEANING[c]); }).join('; ') + '.'
            + (worn ? '\nWhat each person is supposed to wear:\n' + worn : ''),
          'In your answer, list only the problems you can confirm, with the same code and person number, and say for each whether it is serious. Leave out the ones you cannot see. If you notice another serious problem that was not reported, you may add it.'
        ].join('\n');
      }
    }
  };

  // 複查時告訴 Opus 每個代碼是什麼意思（英文）
  var MEANING = {
    extra_person: 'a person was added', missing_person: 'a person is missing', person_moved: 'a person is not where they were',
    person_resized: 'a person became bigger or smaller in the frame', pose_changed: 'the pose changed', hands_wrong: 'hands or limbs look wrong',
    head_too_big: 'the head is too big for the body', head_too_small: 'the head is too small for the body', body_reshaped: 'the body was stretched, slimmed or shortened',
    clothes_changed: 'the clothes changed', modern_clothes_left: 'modern clothing items were left in a historical costume', hair_covered: 'a new hat, hood or scarf covers the hair',
    photo_left: "parts of the photo's own background or an edge of the pasted rectangle were left around the people",
    floating: 'people do not stand on the ground', light_mismatch: 'people and place are lit differently', faces_too_dark: 'faces are much darker than the scene',
    orange_cast: 'skin looks strongly orange', cutout_halo: 'an outline around the people as if cut out', text_or_logo: 'readable text, logo or watermark',
    malformed_object: 'a clearly malformed object next to the people', extra_figure_near: 'an extra figure or object right next to the people', not_photographic: 'it does not look like a photograph',
    style_mixed: 'people and background are in different drawing styles', edge_visible: 'the edge of the pasted face is visible',
    tone_mismatch: 'face and neck do not match in color or brightness', sharpness_mismatch: 'the pasted face is clearly sharper or blurrier than its surroundings',
    doubled_features: 'doubled jawline, eyebrows, hairline or other features', face_shifted: 'the face is shifted or rotated against the head',
    face_size_off: 'the face is too big or too small for the head', hair_differs: 'the hair differs from the photo', glasses_differ: 'the glasses differ from the photo',
    face_shape_differs: 'the face shape differs from the photo', eyes_enlarged: 'the eyes are larger than in the photo', eyes_differ: 'eyes or eyebrows differ from the photo',
    nose_mouth_differ: 'nose or mouth differ from the photo', expression_differs: 'the expression differs from the photo', looks_younger: 'the person looks younger or more polished',
    skin_tone_differs: 'the skin tone differs from the photo',
    extra_at_head: 'something that does not belong there sits on or sticks out of the hair or hat', missing_at_head: 'a part of the hair, the hat or the head is missing',
    feet_wrong: 'a leg, a foot or a shoe is extra, missing or badly drawn', leftover_near: 'a thing or an added passer-by near the people that is neither theirs nor in the empty scene', other: 'another problem'
  };

  // 坐姿時意思不同的幾個
  var MEANING_SIT = {
    person_moved: 'the person is not where the head and the dummy were', pose_changed: 'the person does not sit the way the dummy did',
    clothes_changed: 'the clothes differ from the original photo', floating: 'the person does not really rest on the stone wall',
    photo_left: "parts of the photo's own background or of the grey dummy, or an edge of the cut-out, were left around the person"
  };

  // 中世紀時意思不同的：衣服本來就是故意換的
  var MEANING_VINTAGE = {
    clothes_changed: 'someone clearly wears something else than they are supposed to: another kind of garment, another main color, or the clothes of another person'
  };

  // 有人戴新的頭飾時意思不同的
  var MEANING_HATS = {
    hair_covered: 'the new headwear hides the forehead, the bangs or the hair beside the face, or someone wears new headwear they are not supposed to wear',
    extra_at_head: 'something that is neither hair nor part of the new headwear sits on or sticks out of the hair or the headwear (hair that became longer or looks different is other)',
    missing_at_head: 'a part of the hair, the headwear or the head is missing'
  };

  var ALL_CODES = Object.keys(ISSUES);

  function codesOf(name) { return CHECKERS[name].codes || ALL_CODES; }

  /* 回答的格式（給 Anthropic 的固定格式輸出用）。z 是 zod。
     固定格式不支援數字的上下限，所以 score 的 0～5、person 的範圍都在 normalizeAnswer 裡自己檢查。 */
  function answerSchema(z, name) {
    var judged = {
      score: z.number().int(),
      issues: z.array(z.object({
        code: z.enum(codesOf(name)),
        person: z.number().int(),
        serious: z.boolean(),
        note: z.string()
      })),
      summary: z.string()
    };
    if (name !== 'zoom') return z.object(judged);
    // 放大檢查：欄位的順序就是模型寫的順序，先寫看到的再判斷
    return z.object({
      people: z.array(z.object({
        person: z.number().int(),
        head_outline: z.string(),
        hands_photo: z.array(z.string()),
        hands_finished: z.array(z.object({ where: z.string(), wrist_and_sleeve: z.string() })),
        sleeves: z.array(z.string()),
        feet: z.string(),
        skin: z.string()
      })),
      beside: z.string(),
      issues: judged.issues, score: judged.score, summary: judged.summary
    });
  }

  /* 把模型的回答整理成可以用的樣子；不合格式回 null（當成沒檢查）。
     「通過與否」不問模型，由問題清單推出來（沒有嚴重的問題＝通過），免得模型自己前後矛盾。
     文件寫列舉值的大小寫不保證，所以代碼先轉小寫再比。放大檢查寫在前面的那些（people、beside）只是讓它先看清楚，這裡不收。 */
  function normalizeAnswer(name, obj, n) {
    if (!obj || typeof obj !== 'object' || !Array.isArray(obj.issues)) return null;
    var score = obj.score;
    if (typeof score !== 'number' || !isFinite(score) || score !== Math.floor(score) || score < 0 || score > 5) return null;
    var codes = codesOf(name), issues = [];
    for (var i = 0; i < obj.issues.length; i++) {
      var it = obj.issues[i];
      if (!it || typeof it !== 'object' || typeof it.code !== 'string' || typeof it.serious !== 'boolean') return null;
      var code = it.code.toLowerCase();
      if (codes.indexOf(code) < 0) return null;
      var person = it.person;
      if (typeof person !== 'number' || person !== Math.floor(person) || person < 0 || person > n) return null;
      issues.push({ code: code, person: person, serious: it.serious, note: typeof it.note === 'string' ? it.note.slice(0, 300) : '' });
    }
    var serious = issues.filter(function (x) { return x.serious; });
    return { pass: serious.length === 0, score: score, issues: issues, summary: typeof obj.summary === 'string' ? obj.summary.slice(0, 300) : '' };
  }

  /* 一次檢查要送的東西：模型、思考深度、說明、內容（文字與圖的代號交錯）。
     圖前面各有一行「Image k:」，最後才是問題。沒有要看的圖（例如沒有貼回的臉）回 null。 */
  function checkerRequest(name, ctx) {
    var c = CHECKERS[name];
    if (!c) throw new Error('unknown checker');
    var keys = c.images(ctx);
    if (!keys.length || (name === 'seam' && keys.length < 2)) return null;
    var content = [];
    keys.forEach(function (k, i) {
      content.push({ type: 'text', text: 'Image ' + (i + 1) + ':' });
      content.push({ type: 'image', key: k });
    });
    content.push({ type: 'text', text: c.text(ctx) + '\n\nIssue codes you can use: ' + codesOf(name).join(', ') + '.' });
    return { checker: name, model: c.model, effort: c.effort, maxTokens: c.maxTokens, timeoutMs: c.timeoutMs || 0, system: c.system || SYSTEM, content: content };
  }

  return {
    VERSION: VERSION, STYLES: ['real', 'vintage', 'anime'], TEMPLATES: TEMPLATES, PLACES: PLACES, SIT: SIT, SIT_TEMPLATES: SIT_TEMPLATES, SIT_PLACE: SIT_PLACE, FRAMING: FRAMING, CLOTHES: CLOTHES, COLORS: COLORS, CLOTHES_MENU: CLOTHES_MENU, FIRST_CLOTHES: FIRST_CLOTHES, DRESS: DRESS, HEADWEAR: HEADWEAR, OUTFIT: OUTFIT, HEADS: HEADS, HATS_OFF: HATS_OFF, MAX_IMAGES: MAX_IMAGES, SKIN_SENTENCE: SKIN_SENTENCE, COMPLETE: COMPLETE, FACE_SIZE: FACE_SIZE,
    shootPrompt: shootPrompt, baseOf: baseOf, plainOf: plainOf, wearKey: wearKey, hatOn: hatOn, anyHat: anyHat, colorsOf: colorsOf, freeColor: freeColor, outfitsOf: outfitsOf, outfitsFit: outfitsFit, plainImages: plainImages, wornText: wornText, facesSentence: facesSentence, headWhere: headWhere, figureShare: figureShare,
    HAIKU: HAIKU, OPUS: OPUS, SYSTEM: SYSTEM, ZOOM_SYSTEM: ZOOM_SYSTEM, ISSUES: ISSUES, MEANING: MEANING, MEANING_SIT: MEANING_SIT, MEANING_VINTAGE: MEANING_VINTAGE, MEANING_HATS: MEANING_HATS, CHECKERS: CHECKERS,
    codesOf: codesOf, answerSchema: answerSchema, normalizeAnswer: normalizeAnswer, checkerRequest: checkerRequest
  };
});
