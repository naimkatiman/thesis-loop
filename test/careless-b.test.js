import test from 'node:test';
import { careless } from './screenkit.js';

test('a careless person pressing things for 11 months never breaks a screen (11)', { timeout: 150_000 }, (t) => careless(11, (...x) => t.diagnostic(x.join(' '))));
