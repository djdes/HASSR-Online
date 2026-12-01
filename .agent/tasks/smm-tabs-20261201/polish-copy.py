import json
from pathlib import Path
texts = {
 'ru': dict(emptyPlan='Запланированных постов нет. Откройте вкладку «Создать пост», выберите время и нажмите «Запланировать».', emptyPosts='Создайте первый пост на вкладке «Создать пост» — здесь появится его статус публикации.', selectChannel='Выберите хотя бы один канал в редакторе.', connectChannel='Сначала подключите канал на вкладке «Настройки каналов».'),
 'en': dict(emptyPlan='No posts are scheduled. Open Create post, choose a time and select Schedule.', emptyPosts='Create your first post on the Create post tab to see its publication status here.', selectChannel='Select at least one channel in the composer.', connectChannel='First connect a channel on the Channel settings tab.'),
 'uz': dict(emptyPlan='Rejalashtirilgan postlar yo‘q. Post yaratish bo‘limini oching, vaqtni tanlang va Rejalashtirish tugmasini bosing.', emptyPosts='Birinchi postni Post yaratish bo‘limida yarating — uning nashr holati shu yerda ko‘rinadi.', selectChannel='Muharrirda kamida bitta kanalni tanlang.', connectChannel='Avval Kanal sozlamalari bo‘limida kanalni ulang.'),
}
for locale, values in texts.items():
 p=Path(f'src/i18n/messages/{locale}.json')
 data=json.loads(p.read_text(encoding='utf-8'));data['smmWorkspace'].update(values)
 p.write_text(json.dumps(data,ensure_ascii=False,indent=2)+'\n',encoding='utf-8')
