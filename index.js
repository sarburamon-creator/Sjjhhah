import { Client, GatewayIntentBits, REST, Routes, SlashCommandBuilder, EmbedBuilder } from 'discord.js';
import OpenAI from 'openai';
import axios from 'axios';
import pdf from 'pdf-parse';
import dotenv from 'dotenv';
import fs from 'fs/promises';

dotenv.config();

/* ================= CONFIG ================= */
const DISCORD_TOKEN = process.env.DISCORD_TOKEN;
const CLIENT_ID = process.env.CLIENT_ID;
const OPENAI_API_KEY = process.env.OPENAI_API_KEY;
const OPENAI_API_BASE_URL = process.env.OPENAI_API_BASE_URL;

if (!DISCORD_TOKEN || !CLIENT_ID || !OPENAI_API_KEY || !OPENAI_API_BASE_URL) {
    console.error('❌ Lipsesc variabile din .env');
    process.exit(1);
}

const openai = new OpenAI({
    apiKey: OPENAI_API_KEY,
    baseURL: OPENAI_API_BASE_URL
});

/* ================= DISCORD CLIENT ================= */
const client = new Client({
    intents: [
        GatewayIntentBits.Guilds,
        GatewayIntentBits.GuildMessages,
        GatewayIntentBits.MessageContent
    ]
});

/* ================= REGULAMENT ================= */
let regulament = { text: '', loaded: false, uploadedBy: null, uploadedAt: null, pages: 0 };

async function saveRegulament() {
    await fs.writeFile('regulament.json', JSON.stringify(regulament, null, 2));
}

async function loadRegulament() {
    try {
        const data = await fs.readFile('regulament.json', 'utf-8');
        regulament = JSON.parse(data);
        console.log('✅ Regulament încărcat din fișier');
    } catch {}
}

/* ================= SLASH COMMANDS ================= */
const commands = [
    new SlashCommandBuilder().setName('aiassistant').setDescription('Pornește asistentul AI'),
    new SlashCommandBuilder()
        .setName('upload_regulament')
        .setDescription('Încarcă PDF regulament')
        .addAttachmentOption(o => o.setName('pdf').setDescription('Fișier PDF').setRequired(true)),
    new SlashCommandBuilder().setName('status').setDescription('Status regulament')
];

async function registerCommands() {
    const rest = new REST({ version: '10' }).setToken(DISCORD_TOKEN);
    await rest.put(Routes.applicationCommands(CLIENT_ID), { body: commands });
}

/* ================= PDF ================= */
async function processPDF(url) {
    const res = await axios.get(url, { responseType: 'arraybuffer' });
    const data = await pdf(Buffer.from(res.data));
    return data;
}

/* ================= IMAGE VISION ================= */
async function analyzeImage(imageUrl) {
    const res = await openai.chat.completions.create({
        model: 'gpt-4o',
        messages: [
            { role: 'system', content: 'Extrage textul complet din imagine și listează întrebarea cu variantele A,B,C,D.' },
            { role: 'user', content: `Imagine URL: ${imageUrl}` }
        ],
        max_tokens: 1500,
        temperature: 0.1
    });
    return res.choices[0].message.content;
}

/* ================= FIND ANSWER ================= */
async function findAnswerInRegulament(question) {
    if (!regulament.loaded || !regulament.text) {
        return '❌ Regulamentul nu este încărcat.';
    }
    const res = await openai.chat.completions.create({
        model: 'gpt-4o',
        messages: [
            { role: 'system', content: `Ești un expert. Răspunde strict pe baza regulamentului: ${regulament.text}` },
            { role: 'user', content: question }
        ],
        temperature: 0.1,
        max_tokens: 1000
    });
    return res.choices[0].message.content;
}

/* ================= EVENT READY ================= */
client.once('ready', async () => {
    console.log(`🤖 Bot online: ${client.user.tag}`);
    await registerCommands();
    await loadRegulament();
});

/* ================= EVENT INTERACTION ================= */
client.on('interactionCreate', async interaction => {
    if (!interaction.isChatInputCommand()) return;

    const { commandName, user } = interaction;

    if (commandName === 'aiassistant') {
        await interaction.reply('🤖 AI Assistant activat! Trimite o imagine sau scrie întrebarea.');
    }

    if (commandName === 'upload_regulament') {
        await interaction.deferReply();
        try {
            const attachment = interaction.options.getAttachment('pdf');
            if (!attachment.name.toLowerCase().endsWith('.pdf')) {
                return interaction.editReply('❌ Te rog să încarci un fișier PDF valid!');
            }

            const data = await processPDF(attachment.url);
            regulament = {
                text: data.text,
                loaded: true,
                uploadedBy: user.tag,
                uploadedAt: new Date().toISOString(),
                pages: data.numpages
            };
            await saveRegulament();

            await interaction.editReply(`✅ Regulament încărcat: ${attachment.name} (${data.numpages} pagini)`);
        } catch (err) {
            console.error(err);
            await interaction.editReply('❌ Eroare la procesarea PDF-ului.');
        }
    }

    if (commandName === 'status') {
        const msg = regulament.loaded
            ? `✅ Regulament încărcat. Pagini: ${regulament.pages}`
            : '❌ Regulament neîncărcat.';
        await interaction.reply(msg);
    }
});

/* ================= EVENT MESSAGE ================= */
client.on('messageCreate', async message => {
    if (message.author.bot) return;

    // Analiză imagine
    if (message.attachments.size > 0) {
        const image = message.attachments.find(att => att.contentType?.startsWith('image/'));
        if (image && regulament.loaded) {
            const msg = await message.reply('⏳ Analizez imaginea...');
            try {
                const question = await analyzeImage(image.url);
                const answer = await findAnswerInRegulament(question);
                await msg.edit(`**Întrebare:**\n${question}\n\n**Răspuns:**\n${answer}`);
            } catch (err) {
                console.error(err);
                await msg.edit('❌ Eroare la analizarea imaginii.');
            }
        }
    }

    // Text direct
    if (message.content.length > 5 && regulament.loaded) {
        const reply = await findAnswerInRegulament(message.content);
        message.reply(`💡 Răspuns:\n${reply}`);
    }
});

/* ================= PORNIRE BOT ================= */
client.login(DISCORD_TOKEN);
console.log('🚀 Bot pornit...');
