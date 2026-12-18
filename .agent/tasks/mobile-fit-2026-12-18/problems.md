# Initial layout failures and corrections

The initial Chromium pass recorded fourteen failures across viewport and theme combinations. The inspection help button overlapped the inspection action on phones. The help label overflowed at 640px. Brakerage fields were wider than their cells at 320px and 360px. On the two landscape phones, fixed navigation and sticky actions took up more than 45% of the screen.

Keep help in normal flow. Stack narrow controls, use compact navigation and allow the form action to scroll on short screens. A screenshot review then exposed a misaligned output weight input beside the production time hint. Use aligned grid rows and verify input positions.

The expanded pass caught the fourth commission step overflowing its container on 320px and widths from 640px upward. Use container width for the stepper and list. The checkbox has a deliberate invisible hit area. Test its label bounds and width instead of its internal scroll width.

Evidence comes from the rerun in raw/layout.cjs.
