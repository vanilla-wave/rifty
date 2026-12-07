// node pptx-masters.cjs <out>: a custom layout, a slide master (background image by path,
// placeholders, slide number), speaker notes, sections, rtl, metadata.
const PptxGenJS = require('pptxgenjs');
const out = process.argv[2];
const pptx = new PptxGenJS();
pptx.defineLayout({ name: 'A4', width: 11.69, height: 8.27 });
pptx.layout = 'A4';
pptx.author = 'probe';
pptx.company = 'probe co';
pptx.subject = 'masters';
pptx.title = 'Masters';
pptx.defineSlideMaster({
  title: 'MASTER',
  background: { path: 'fixtures/img.png' },
  objects: [
    { rect: { x: 0, y: 7.5, w: '100%', h: 0.77, fill: { color: '003366' } } },
    { text: { text: 'Footer', options: { x: 0.3, y: 7.6, w: 5, h: 0.5, color: 'FFFFFF' } } },
    {
      placeholder: {
        options: { name: 'body', type: 'body', x: 0.6, y: 1.5, w: 10, h: 5 },
        text: 'Body here',
      },
    },
  ],
  slideNumber: { x: 11, y: 7.7, color: 'FFFFFF' },
});
pptx.addSection({ title: 'Intro' });
const a = pptx.addSlide({ masterName: 'MASTER', sectionTitle: 'Intro' });
a.addText('Filled placeholder', { placeholder: 'body' });
a.addNotes('Speaker notes for slide one.\nSecond line.');
pptx.addSection({ title: 'More' });
const b = pptx.addSlide({ sectionTitle: 'More' });
b.background = { color: 'F1F1F1' };
b.addText('RTL שלום', { x: 1, y: 1, w: 6, h: 1, rtlMode: true, lang: 'he-IL' });
b.addNotes('Notes two');
b.hidden = true;
pptx.writeFile({ fileName: out }).then((n) => console.log('wrote', n));
