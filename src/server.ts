import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import morgan from 'morgan';
import screenshotRouter from './routes/screenshot';

const app = express();

app.use(cors());
app.use(morgan('dev'));

app.get('/health', (_req, res) => res.json({ ok: true }));

app.use('/screenshot', screenshotRouter);

const PORT = Number(process.env.PORT || 3000);
app.listen(PORT, () => {
  console.log(`Screenshot API listening on http://localhost:${PORT}`);
});
