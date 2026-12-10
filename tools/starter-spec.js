// The starter food list: which generic foods ship with OpenIntake, what we
// call them, and which record they come from in each regional dataset.
// Nutrition values are never typed here: tools/build-starter.js reads them
// from the official data files.
//
// Fields:
//   key       stable id suffix (food id = "gen_" + key); never reuse or rename
//   name      display name; includes the state (raw / cooked / drained) when it matters
//   category  foods sharing a category are variants of each other
//   state     raw | cooked | drained | dry | prepared
//   usda      exact USDA FoodData Central (SR Legacy) description
//   cnf       regular expression for the Canadian Nutrient File description (optional)
//   portions  { ourUnit: regex on the USDA portion modifier }; size words
//             (small/medium/large/extra large/jumbo), slice, cup, tbsp, tsp are
//             picked up automatically when a portion is not listed
//   unit      regex for the USDA portion that is "one" of the food (one egg, one banana)
//   defaultUnit  unit used when the user gives a count and no unit
//   aliases   extra names
'use strict';

const E = (key, name, category, state, usda, extra) => Object.assign({ key, name, category, state, usda }, extra || {});

const FOODS = [
  // Eggs
  E('egg_raw', 'Egg, whole, raw', 'egg', 'raw', 'Egg, whole, raw, fresh', { defaultUnit: 'large', aliases: ['whole egg'], cnf: '^Egg, chicken, whole, raw' }),
  E('egg_boiled', 'Egg, hard-boiled', 'egg', 'cooked', 'Egg, whole, cooked, hard-boiled', { defaultUnit: 'large', aliases: ['boiled egg'], cnf: '^Egg, chicken, whole, cooked, hard-boiled' }),
  E('egg_fried', 'Egg, fried', 'egg', 'cooked', 'Egg, whole, cooked, fried', { defaultUnit: 'large', aliases: ['fried egg'], cnf: '^Egg, chicken, whole, cooked, fried' }),
  E('egg_scrambled', 'Egg, scrambled', 'egg', 'cooked', 'Egg, whole, cooked, scrambled', { aliases: ['scrambled eggs'], cnf: '^Egg, chicken, whole, cooked, scrambled' }),
  E('egg_white', 'Egg white, raw', 'egg white', 'raw', 'Egg, white, raw, fresh', { defaultUnit: 'large', cnf: '^Egg, chicken, white, raw' }),

  // Fruit
  E('banana', 'Banana', 'banana', 'raw', 'Bananas, raw', { defaultUnit: 'medium', portions: { cup: '^cup, sliced' }, cnf: '^Banana, raw' }),
  E('apple', 'Apple, with skin', 'apple', 'raw', "Apples, raw, with skin (Includes foods for USDA's Food Distribution Program)", { defaultUnit: 'medium', portions: { cup: '^cup slices' }, cnf: '^Apple, raw, with skin' }),
  E('orange', 'Orange', 'orange', 'raw', 'Oranges, raw, all commercial varieties', { unit: '^fruit', defaultUnit: 'unit', cnf: '^Orange, raw, all commercial' }),
  E('strawberries', 'Strawberries', 'strawberry', 'raw', 'Strawberries, raw', { portions: { cup: '^cup, halves' }, cnf: '^Strawberries, raw' }),
  E('blueberries', 'Blueberries', 'blueberry', 'raw', 'Blueberries, raw', { cnf: '^Blueberries, raw' }),
  E('grapes', 'Grapes', 'grape', 'raw', 'Grapes, red or green (European type, such as Thompson seedless), raw', { unit: '^grape', cnf: '^Grapes, red or green' }),
  E('avocado', 'Avocado', 'avocado', 'raw', 'Avocados, raw, all commercial varieties', { unit: '^avocado', defaultUnit: 'unit', portions: { cup: '^cup, sliced' }, cnf: '^Avocado, raw, all commercial' }),
  E('pear', 'Pear', 'pear', 'raw', 'Pears, raw', { defaultUnit: 'medium', portions: { cup: '^cup, slices' }, cnf: '^Pear, raw' }),
  E('mango', 'Mango', 'mango', 'raw', 'Mangos, raw', { unit: '^fruit without refuse', defaultUnit: 'unit', cnf: '^Mango, raw' }),
  E('pineapple', 'Pineapple', 'pineapple', 'raw', 'Pineapple, raw, all varieties', { portions: { cup: '^cup, chunks' }, cnf: '^Pineapple, raw' }),
  E('raspberries', 'Raspberries', 'raspberry', 'raw', 'Raspberries, raw', { cnf: '^Raspberries, raw' }),
  E('watermelon', 'Watermelon', 'watermelon', 'raw', 'Watermelon, raw', { portions: { cup: '^cup, diced', wedge: '^wedge' }, cnf: '^Watermelon, raw' }),
  E('kiwi', 'Kiwifruit', 'kiwi', 'raw', 'Kiwifruit, green, raw', { unit: '^fruit', defaultUnit: 'unit', aliases: ['kiwifruit'], cnf: '^Kiwifruit' }),
  E('peach', 'Peach', 'peach', 'raw', 'Peaches, yellow, raw', { defaultUnit: 'medium', portions: { cup: '^cup slices' }, cnf: '^Peach, raw' }),
  E('cherries', 'Cherries, sweet', 'cherry', 'raw', 'Cherries, sweet, raw', { unit: '^cherry$', cnf: '^Cherries, sweet, raw' }),
  E('raisins', 'Raisins', 'raisin', 'dry', "Raisins, dark, seedless (Includes foods for USDA's Food Distribution Program)", { cnf: '^Raisins, seedless' }),
  E('dates', 'Dates, Medjool', 'date', 'dry', 'Dates, medjool', { unit: '^date, pitted', defaultUnit: 'unit', aliases: ['medjool dates'], cnf: '^Dates?, medjool' }),

  // Vegetables
  E('broccoli_raw', 'Broccoli, raw', 'broccoli', 'raw', 'Broccoli, raw', { portions: { cup: '^cup chopped' }, cnf: '^Broccoli, raw' }),
  E('broccoli_boiled', 'Broccoli, boiled', 'broccoli', 'cooked', 'Broccoli, cooked, boiled, drained, without salt', { portions: { cup: '^cup, chopped' }, aliases: ['cooked broccoli'], cnf: '^Broccoli, boiled, drained' }),
  E('carrot_raw', 'Carrot, raw', 'carrot', 'raw', 'Carrots, raw', { defaultUnit: 'medium', portions: { cup: '^cup chopped' }, cnf: '^Carrot, raw' }),
  E('carrot_boiled', 'Carrot, boiled', 'carrot', 'cooked', 'Carrots, cooked, boiled, drained, without salt', { portions: { cup: '^cup slices' }, aliases: ['cooked carrots'], cnf: '^Carrot, boiled, drained' }),
  E('spinach_raw', 'Spinach, raw', 'spinach', 'raw', 'Spinach, raw', { cnf: '^Spinach, raw' }),
  E('spinach_boiled', 'Spinach, boiled', 'spinach', 'cooked', 'Spinach, cooked, boiled, drained, without salt', { aliases: ['cooked spinach'], cnf: '^Spinach, boiled, drained' }),
  E('tomato', 'Tomato', 'tomato', 'raw', 'Tomatoes, red, ripe, raw, year round average', { defaultUnit: 'medium', portions: { cup: '^cup, chopped' }, cnf: '^Tomato, red, ripe, raw' }),
  E('cucumber', 'Cucumber, with peel', 'cucumber', 'raw', 'Cucumber, with peel, raw', { unit: '^cucumber', portions: { cup: '^cup slices' }, cnf: '^Cucumber, with peel, raw' }),
  E('romaine', 'Lettuce, romaine', 'lettuce', 'raw', 'Lettuce, cos or romaine, raw', { portions: { cup: '^cup shredded' }, aliases: ['romaine'], cnf: '^Lettuce, cos or romaine, raw' }),
  E('onion', 'Onion', 'onion', 'raw', 'Onions, raw', { defaultUnit: 'medium', portions: { cup: '^cup, chopped' }, cnf: '^Onions?, raw' }),
  E('red_pepper', 'Red bell pepper', 'bell pepper', 'raw', 'Peppers, sweet, red, raw', { defaultUnit: 'medium', portions: { cup: '^cup, chopped' }, aliases: ['red pepper'], cnf: '^Pepper, sweet, red, raw' }),
  E('potato_raw', 'Potato, raw', 'potato', 'raw', 'Potatoes, flesh and skin, raw', { defaultUnit: 'medium', cnf: '^Potato, flesh and skin, raw' }),
  E('potato_boiled', 'Potato, boiled', 'potato', 'cooked', 'Potatoes, boiled, cooked in skin, flesh, without salt', { aliases: ['boiled potatoes'], cnf: '^Potato, boiled, cooked in skin, flesh' }),
  E('potato_baked', 'Potato, baked', 'potato', 'cooked', 'Potatoes, baked, flesh and skin, without salt', { defaultUnit: 'medium', aliases: ['baked potato'], cnf: '^Potato, baked, flesh and skin' }),
  E('sweet_potato_raw', 'Sweet potato, raw', 'sweet potato', 'raw', "Sweet potato, raw, unprepared (Includes foods for USDA's Food Distribution Program)", { cnf: '^Sweet potato, raw' }),
  E('sweet_potato_baked', 'Sweet potato, baked', 'sweet potato', 'cooked', 'Sweet potato, cooked, baked in skin, flesh, without salt', { defaultUnit: 'medium', cnf: '^Sweet potato, baked in skin' }),
  E('mushrooms', 'Mushrooms, white', 'mushroom', 'raw', 'Mushrooms, white, raw', { portions: { cup: '^cup, pieces or slices' }, cnf: '^Mushrooms?, white, raw' }),
  E('peas', 'Green peas, cooked from frozen', 'peas', 'cooked', 'Peas, green, frozen, cooked, boiled, drained, without salt', { aliases: ['peas'], cnf: '^Peas, green, frozen, boiled' }),
  E('corn_raw', 'Sweet corn, raw', 'corn', 'raw', 'Corn, sweet, yellow, raw', { defaultUnit: 'medium', aliases: ['corn on the cob'], cnf: '^Corn, sweet, yellow, raw' }),
  E('corn_canned', 'Sweet corn, canned, drained', 'corn', 'drained', 'Corn, sweet, yellow, canned, whole kernel, drained solids', { aliases: ['canned corn'], cnf: '^Corn, sweet, yellow, canned, whole kernel, drained' }),
  E('cauliflower', 'Cauliflower, raw', 'cauliflower', 'raw', 'Cauliflower, raw', { portions: { cup: '^cup chopped' }, cnf: '^Cauliflower, raw' }),
  E('zucchini', 'Zucchini, raw', 'zucchini', 'raw', 'Squash, summer, zucchini, includes skin, raw', { defaultUnit: 'medium', portions: { cup: '^cup, chopped' }, cnf: '^Squash, summer, zucchini, with skin, raw' }),
  E('kale', 'Kale, raw', 'kale', 'raw', 'Kale, raw', { cnf: '^Kale, raw' }),
  E('green_beans', 'Green beans, raw', 'green bean', 'raw', 'Beans, snap, green, raw', { aliases: ['string beans'], cnf: '^Beans, snap, green, raw' }),
  E('garlic', 'Garlic', 'garlic', 'raw', 'Garlic, raw', { unit: '^clove', defaultUnit: 'clove', portions: { clove: '^clove' }, cnf: '^Garlic, raw' }),

  // Meat & poultry
  E('chicken_breast_raw', 'Chicken breast, raw', 'chicken breast', 'raw', 'Chicken, broiler or fryers, breast, skinless, boneless, meat only, raw', { cnf: '^Chicken, broiler, breast, meat, raw' }),
  E('chicken_breast_cooked', 'Chicken breast, cooked', 'chicken breast', 'cooked', 'Chicken, broilers or fryers, breast, meat only, cooked, roasted', { aliases: ['roast chicken breast', 'grilled chicken breast'], cnf: '^Chicken, broiler, breast, meat, roasted' }),
  E('chicken_thigh_raw', 'Chicken thigh, raw', 'chicken thigh', 'raw', 'Chicken, broilers or fryers, dark meat, thigh, meat only, raw', { cnf: '^Chicken, broiler, thigh, meat, raw' }),
  E('chicken_thigh_cooked', 'Chicken thigh, cooked', 'chicken thigh', 'cooked', 'Chicken, broilers or fryers, thigh, meat only, cooked, roasted', { cnf: '^Chicken, broiler, thigh, meat, roasted' }),
  E('beef_90_raw', 'Ground beef 90% lean, raw', 'ground beef', 'raw', 'Beef, ground, 90% lean meat / 10% fat, raw', { aliases: ['extra lean ground beef raw'], cnf: '^Beef, ground, extra lean, raw' }),
  E('beef_90_cooked', 'Ground beef 90% lean, cooked', 'ground beef', 'cooked', 'Beef, ground, 90% lean meat / 10% fat, crumbles, cooked, pan-browned', { cnf: '^Beef, ground, extra lean, pan-fried' }),
  E('beef_85_raw', 'Ground beef 85% lean, raw', 'ground beef', 'raw', "Beef, ground, 85% lean meat / 15% fat, raw (Includes foods for USDA's Food Distribution Program)", { cnf: '^Beef, ground, lean, raw' }),
  E('sirloin_raw', 'Sirloin steak, lean, raw', 'steak', 'raw', 'Beef, top sirloin, steak, separable lean only, trimmed to 1/8" fat, select, raw', { aliases: ['steak raw'], cnf: '^Beef, sirloin, top, steak, lean, raw' }),
  E('sirloin_cooked', 'Sirloin steak, lean, cooked', 'steak', 'cooked', 'Beef, top sirloin, steak, separable lean only, trimmed to 1/8" fat, select, cooked, broiled', { cnf: '^Beef, sirloin, top, steak, lean, broiled' }),
  E('pork_tenderloin_raw', 'Pork tenderloin, raw', 'pork tenderloin', 'raw', 'Pork, fresh, loin, tenderloin, separable lean only, raw', { cnf: '^Pork, fresh, loin, tenderloin, lean, raw' }),
  E('pork_tenderloin_cooked', 'Pork tenderloin, cooked', 'pork tenderloin', 'cooked', 'Pork, fresh, loin, tenderloin, separable lean only, cooked, roasted', { cnf: '^Pork, fresh, loin, tenderloin, lean, roasted' }),
  E('bacon_raw', 'Bacon, raw', 'bacon', 'raw', 'Pork, cured, bacon, unprepared', { portions: { slice: '^slice' }, cnf: '^Pork, cured, bacon, raw' }),
  E('bacon_cooked', 'Bacon, cooked', 'bacon', 'cooked', 'Pork, cured, bacon, pre-sliced, cooked, pan-fried', { defaultUnit: 'slice', portions: { slice: '^slice' }, cnf: '^Pork, cured, bacon, (pan-)?fried' }),
  E('turkey_ground_raw', 'Ground turkey, raw', 'ground turkey', 'raw', 'Turkey, Ground, raw', { cnf: '^Turkey, ground, raw' }),
  E('turkey_ground_cooked', 'Ground turkey, cooked', 'ground turkey', 'cooked', 'Turkey, Ground, cooked', { cnf: '^Turkey, ground, (cooked|pan-fried)' }),
  E('ham', 'Ham, sliced', 'ham', 'prepared', 'Ham, sliced, regular (approximately 11% fat)', { defaultUnit: 'slice', portions: { slice: '^slice' }, cnf: '^Ham, sliced, regular' }),
  E('lamb_ground_raw', 'Ground lamb, raw', 'ground lamb', 'raw', 'Lamb, ground, raw', { cnf: '^Lamb, ground, raw' }),
  E('lamb_ground_cooked', 'Ground lamb, cooked', 'ground lamb', 'cooked', 'Lamb, ground, cooked, broiled', { cnf: '^Lamb, ground, broiled' }),

  // Fish & seafood
  E('salmon_raw', 'Salmon, Atlantic farmed, raw', 'salmon', 'raw', 'Fish, salmon, Atlantic, farmed, raw', { cnf: '^Salmon, Atlantic, farmed, raw' }),
  E('salmon_cooked', 'Salmon, Atlantic farmed, cooked', 'salmon', 'cooked', 'Fish, salmon, Atlantic, farmed, cooked, dry heat', { cnf: '^Salmon, Atlantic, farmed, (cooked|baked)' }),
  E('salmon_canned', 'Salmon, pink, canned, drained', 'salmon', 'drained', 'Fish, salmon, pink, canned, drained solids', { aliases: ['canned salmon'], cnf: '^Salmon, pink, canned' }),
  E('tuna_canned', 'Tuna, light, canned in water, drained', 'tuna', 'drained', "Fish, tuna, light, canned in water, drained solids (Includes foods for USDA's Food Distribution Program)", { aliases: ['canned tuna', 'tuna can'], portions: { can: '^can' }, cnf: '^Tuna, light, canned in water' }),
  E('cod_raw', 'Cod, Atlantic, raw', 'cod', 'raw', 'Fish, cod, Atlantic, raw', { cnf: '^Cod, Atlantic, raw' }),
  E('cod_cooked', 'Cod, Atlantic, cooked', 'cod', 'cooked', 'Fish, cod, Atlantic, cooked, dry heat', { cnf: '^Cod, Atlantic, (cooked|baked)' }),
  E('shrimp_raw', 'Shrimp, raw', 'shrimp', 'raw', 'Crustaceans, shrimp, raw', { cnf: '^Shrimp, (mixed species, )?raw' }),
  E('shrimp_cooked', 'Shrimp, cooked', 'shrimp', 'cooked', 'Crustaceans, shrimp, cooked', { cnf: '^Shrimp, (mixed species, )?(cooked|boiled)' }),
  E('tilapia_raw', 'Tilapia, raw', 'tilapia', 'raw', 'Fish, tilapia, raw', { cnf: '^Tilapia, raw' }),
  E('tilapia_cooked', 'Tilapia, cooked', 'tilapia', 'cooked', 'Fish, tilapia, cooked, dry heat', { cnf: '^Tilapia, (cooked|baked)' }),

  // Grains (dry weight vs cooked weight differ ~2.5-3x)
  E('white_rice_dry', 'White rice, uncooked', 'white rice', 'dry', 'Rice, white, long-grain, regular, raw, enriched', { aliases: ['dry white rice', 'raw white rice'], cnf: '^Rice, white, long-grain, regular, raw' }),
  E('white_rice_cooked', 'White rice, cooked', 'white rice', 'cooked', 'Rice, white, long-grain, regular, enriched, cooked', { cnf: '^Rice, white, long-grain, regular, cooked' }),
  E('brown_rice_dry', 'Brown rice, uncooked', 'brown rice', 'dry', "Rice, brown, long-grain, raw (Includes foods for USDA's Food Distribution Program)", { aliases: ['dry brown rice', 'raw brown rice'], cnf: '^Rice, brown, long-grain, raw' }),
  E('brown_rice_cooked', 'Brown rice, cooked', 'brown rice', 'cooked', "Rice, brown, long-grain, cooked (Includes foods for USDA's Food Distribution Program)", { cnf: '^Rice, brown, long-grain, cooked' }),
  E('oats_dry', 'Rolled oats, dry', 'oats', 'dry', 'Cereals, oats, regular and quick, not fortified, dry', { aliases: ['oatmeal dry', 'rolled oats'], cnf: '^Cereal, hot, oats?, (rolled|regular).*dry' }),
  E('pasta_dry', 'Pasta, uncooked', 'pasta', 'dry', 'Pasta, dry, enriched', { aliases: ['dry pasta', 'dry spaghetti'], cnf: '^Pasta, dry, enriched' }),
  E('pasta_cooked', 'Pasta, cooked', 'pasta', 'cooked', 'Pasta, cooked, enriched, without added salt', { aliases: ['cooked spaghetti'], cnf: '^Pasta, cooked, enriched' }),
  E('ww_pasta_dry', 'Whole-wheat pasta, uncooked', 'whole wheat pasta', 'dry', "Pasta, whole-wheat, dry (Includes foods for USDA's Food Distribution Program)", { cnf: '^Pasta, whole-wheat, dry' }),
  E('ww_pasta_cooked', 'Whole-wheat pasta, cooked', 'whole wheat pasta', 'cooked', "Pasta, whole-wheat, cooked (Includes foods for USDA's Food Distribution Program)", { cnf: '^Pasta, whole-wheat, cooked' }),
  E('bread_white', 'White bread', 'bread', 'prepared', 'Bread, white, commercially prepared (includes soft bread crumbs)', { defaultUnit: 'slice', portions: { slice: '^slice$|^slice, regular|^slice' }, cnf: '^Bread, white, commercial' }),
  E('bread_ww', 'Whole-wheat bread', 'bread', 'prepared', 'Bread, whole-wheat, commercially prepared', { defaultUnit: 'slice', portions: { slice: '^slice' }, aliases: ['whole wheat toast', 'brown bread'], cnf: '^Bread, whole wheat, commercial' }),
  E('quinoa_dry', 'Quinoa, uncooked', 'quinoa', 'dry', 'Quinoa, uncooked', { cnf: '^Quinoa, (raw|uncooked)' }),
  E('quinoa_cooked', 'Quinoa, cooked', 'quinoa', 'cooked', 'Quinoa, cooked', { cnf: '^Quinoa, cooked' }),
  E('couscous_dry', 'Couscous, uncooked', 'couscous', 'dry', 'Couscous, dry', { cnf: '^Couscous, (dry|raw)' }),
  E('couscous_cooked', 'Couscous, cooked', 'couscous', 'cooked', 'Couscous, cooked', { cnf: '^Couscous, cooked' }),
  E('tortilla', 'Flour tortilla', 'tortilla', 'prepared', 'Tortillas, ready-to-bake or -fry, flour, refrigerated', { unit: '^tortilla', defaultUnit: 'unit', aliases: ['wrap'], cnf: '^Tortilla, flour' }),
  E('bagel', 'Bagel, plain', 'bagel', 'prepared', 'Bagels, plain, enriched, with calcium propionate (includes onion, poppy, sesame)', { defaultUnit: 'medium', cnf: '^Bagel, plain' }),
  E('barley_dry', 'Pearl barley, uncooked', 'barley', 'dry', 'Barley, pearled, raw', { cnf: '^Barley, pearled, raw' }),
  E('barley_cooked', 'Pearl barley, cooked', 'barley', 'cooked', 'Barley, pearled, cooked', { cnf: '^Barley, pearled, cooked' }),

  // Dairy
  E('milk_whole', 'Milk, whole (3.25%)', 'milk', 'prepared', 'Milk, whole, 3.25% milkfat, with added vitamin D', { aliases: ['whole milk', 'homo milk'], cnf: '^Milk, fluid, (partly skimmed, )?3\\.25' }),
  E('milk_2', 'Milk, 2%', 'milk', 'prepared', 'Milk, reduced fat, fluid, 2% milkfat, with added vitamin A and vitamin D', { aliases: ['2% milk', 'two percent milk'], cnf: '^Milk, fluid, partly skimmed, 2%' }),
  E('milk_1', 'Milk, 1%', 'milk', 'prepared', 'Milk, lowfat, fluid, 1% milkfat, with added vitamin A and vitamin D', { aliases: ['1% milk', 'one percent milk'], cnf: '^Milk, fluid, partly skimmed, 1%' }),
  E('milk_skim', 'Milk, skim', 'milk', 'prepared', 'Milk, nonfat, fluid, with added vitamin A and vitamin D (fat free or skim)', { aliases: ['skim milk', 'fat free milk'], cnf: '^Milk, fluid, skim' }),
  E('greek_yogurt_0', 'Greek yogurt, plain, nonfat', 'greek yogurt', 'prepared', "Yogurt, Greek, plain, nonfat (Includes foods for USDA's Food Distribution Program)", { aliases: ['0% greek yogurt'], cnf: '^Yogurt, Greek, plain, (0%|fat free|nonfat)' }),
  E('greek_yogurt_low', 'Greek yogurt, plain, low fat', 'greek yogurt', 'prepared', 'Yogurt, Greek, plain, lowfat', { aliases: ['2% greek yogurt'], cnf: '^Yogurt, Greek, plain, (2%|low)' }),
  E('greek_yogurt_whole', 'Greek yogurt, plain, whole milk', 'greek yogurt', 'prepared', 'Yogurt, Greek, plain, whole milk', { cnf: '^Yogurt, Greek, plain, (whole|full)' }),
  E('yogurt_whole', 'Yogurt, plain, whole milk', 'yogurt', 'prepared', 'Yogurt, plain, whole milk', { cnf: '^Yogurt, plain, (whole|3)' }),
  E('yogurt_low', 'Yogurt, plain, low fat', 'yogurt', 'prepared', 'Yogurt, plain, low fat', { cnf: '^Yogurt, plain, (low|1)' }),
  E('cheddar', 'Cheddar cheese', 'cheddar', 'prepared', "Cheese, cheddar (Includes foods for USDA's Food Distribution Program)", { portions: { slice: '^slice' }, cnf: '^Cheese, cheddar$' }),
  E('mozzarella', 'Mozzarella, whole milk', 'mozzarella', 'prepared', 'Cheese, mozzarella, whole milk', { cnf: '^Cheese, mozzarella$|^Cheese, mozzarella, whole' }),
  E('mozzarella_ps', 'Mozzarella, part skim', 'mozzarella', 'prepared', 'Cheese, mozzarella, part skim milk', { cnf: '^Cheese, mozzarella, partly skimmed' }),
  E('parmesan', 'Parmesan, grated', 'parmesan', 'prepared', 'Cheese, parmesan, grated', { cnf: '^Cheese, parmesan, grated' }),
  E('feta', 'Feta cheese', 'feta', 'prepared', 'Cheese, feta', { cnf: '^Cheese, feta' }),
  E('swiss', 'Swiss cheese', 'swiss cheese', 'prepared', 'Cheese, swiss', { portions: { slice: '^slice' }, cnf: '^Cheese, swiss' }),
  E('cream_cheese', 'Cream cheese', 'cream cheese', 'prepared', 'Cheese, cream', { cnf: '^Cheese, cream$|^Cheese, cream, regular' }),
  E('cottage_2', 'Cottage cheese, 2%', 'cottage cheese', 'prepared', 'Cheese, cottage, lowfat, 2% milkfat', { cnf: '^Cheese, cottage, 2%' }),
  E('butter', 'Butter, salted', 'butter', 'prepared', 'Butter, salted', { portions: { pat: '^pat' }, cnf: '^Butter, (regular|salted)' }),
  E('heavy_cream', 'Heavy whipping cream', 'cream', 'prepared', 'Cream, fluid, heavy whipping', { aliases: ['whipping cream'], cnf: '^Cream, whipping' }),
  E('half_and_half', 'Half and half', 'cream', 'prepared', 'Cream, fluid, half and half', { aliases: ['half & half', 'table cream'], cnf: '^Cream, half and half' }),

  // Oils & fats
  E('olive_oil', 'Olive oil', 'oil', 'prepared', 'Oil, olive, salad or cooking', { cnf: '^Oil, olive' }),
  E('canola_oil', 'Canola oil', 'oil', 'prepared', 'Oil, canola', { cnf: '^Oil, canola' }),
  E('coconut_oil', 'Coconut oil', 'oil', 'prepared', 'Oil, coconut', { cnf: '^Oil, coconut' }),
  E('vegetable_oil', 'Vegetable oil (soybean)', 'oil', 'prepared', 'Oil, vegetable, soybean, refined', { aliases: ['vegetable oil'], cnf: '^Oil, soybean' }),

  // Legumes, tofu
  E('black_beans_dry', 'Black beans, dry', 'black beans', 'dry', 'Beans, black, mature seeds, raw', { cnf: '^Beans, black, mature seeds, raw' }),
  E('black_beans_cooked', 'Black beans, cooked', 'black beans', 'cooked', 'Beans, black, mature seeds, cooked, boiled, without salt', { cnf: '^Beans, black, mature seeds, boiled' }),
  E('chickpeas_dry', 'Chickpeas, dry', 'chickpeas', 'dry', 'Chickpeas (garbanzo beans, bengal gram), mature seeds, raw', { cnf: '^Chickpeas.*raw' }),
  E('chickpeas_cooked', 'Chickpeas, cooked', 'chickpeas', 'cooked', 'Chickpeas (garbanzo beans, bengal gram), mature seeds, cooked, boiled, without salt', { cnf: '^Chickpeas.*boiled' }),
  E('chickpeas_canned', 'Chickpeas, canned, drained', 'chickpeas', 'drained', 'Chickpeas (garbanzo beans, bengal gram), mature seeds, canned, drained solids', { aliases: ['canned chickpeas', 'garbanzo beans'], cnf: '^Chickpeas.*canned' }),
  E('lentils_dry', 'Lentils, dry', 'lentils', 'dry', 'Lentils, raw', { cnf: '^Lentils, (pink or red, )?raw' }),
  E('lentils_cooked', 'Lentils, cooked', 'lentils', 'cooked', 'Lentils, mature seeds, cooked, boiled, without salt', { cnf: '^Lentils, (mature seeds, )?boiled' }),
  E('kidney_beans_dry', 'Kidney beans, dry', 'kidney beans', 'dry', 'Beans, kidney, all types, mature seeds, raw', { cnf: '^Beans, kidney, (all types, )?(mature seeds, )?raw' }),
  E('kidney_beans_cooked', 'Kidney beans, cooked', 'kidney beans', 'cooked', 'Beans, kidney, all types, mature seeds, cooked, boiled, without salt', { cnf: '^Beans, kidney, (all types, )?(mature seeds, )?boiled' }),
  E('kidney_beans_canned', 'Kidney beans, canned, drained', 'kidney beans', 'drained', 'Beans, kidney, red, mature seeds, canned, drained solids', { aliases: ['canned kidney beans'], cnf: '^Beans, kidney, red, (mature seeds, )?canned' }),
  E('tofu_firm', 'Tofu, firm', 'tofu', 'prepared', 'Tofu, raw, firm, prepared with calcium sulfate', { cnf: '^Tofu, (raw, )?firm' }),

  // Nuts, seeds, spreads
  E('almonds', 'Almonds', 'almond', 'raw', 'Nuts, almonds', { unit: '^almond', cnf: '^Nuts, almonds, (dried|raw)' }),
  E('walnuts', 'Walnuts', 'walnut', 'raw', 'Nuts, walnuts, english', { cnf: '^Nuts, walnuts, (english|dried)' }),
  E('cashews', 'Cashews, raw', 'cashew', 'raw', 'Nuts, cashew nuts, raw', { cnf: '^Nuts, cashew nuts, raw' }),
  E('peanuts', 'Peanuts, dry-roasted', 'peanut', 'prepared', 'Peanuts, all types, dry-roasted, without salt', { cnf: '^Peanuts, all types, dry roasted' }),
  E('peanut_butter', 'Peanut butter, smooth', 'peanut butter', 'prepared', 'Peanut butter, smooth style, without salt', { aliases: ['pb'], cnf: '^Peanut butter, smooth' }),
  E('chia', 'Chia seeds', 'chia seed', 'dry', 'Seeds, chia seeds, dried', { cnf: '^Seeds, chia' }),

  // Sweeteners
  E('honey', 'Honey', 'honey', 'prepared', 'Honey', { cnf: '^Honey' }),
  E('sugar', 'Sugar, white', 'sugar', 'prepared', 'Sugars, granulated', { aliases: ['white sugar'], cnf: '^Sugar, white|^Sugars?, granulated' }),
];

// Category defaults applied when a user has none. Only where every variant is
// nutritionally interchangeable per unit (a large egg is ~the same raw or
// boiled). Raw vs cooked, fat level or bread type is never assumed: the user
// is asked once and the answer is remembered as their default.
const DEFAULTS = {
  egg: 'egg_raw',
  'egg white': 'egg_white',
};

module.exports = { FOODS, DEFAULTS };
