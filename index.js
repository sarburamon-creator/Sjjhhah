import { Client, GatewayIntentBits, REST, Routes, SlashCommandBuilder, EmbedBuilder, AttachmentBuilder } from 'discord.js';
import OpenAI from 'openai';
import pdf from 'pdf-parse';
import dotenv from 'dotenv';
import axios from 'axios';
import fs from 'fs/promises';

dotenv.config();

// ============= CONFIGURARE =============
const DISCORD_TOKEN = process.env.DISCORD_TOKEN;
const CLIENT_ID = process.env.CLIENT_ID; // Application ID de pe Discord Developer Portal
const EMERGENT_LLM_KEY = process.env.EMERGENT_LLM_KEY || 'sk-emergent-bFa6e61E24c7e8d374';
const EMERGENT_BASE_URL = process.env.EMERGENT_BASE_URL || 'https://api.emergent.sh/v1';

// Verificare token Discord
if (!DISCORD_TOKEN) {
    console.error('❌ EROARE: DISCORD_TOKEN lipsește! Adaugă-l în fișierul .env');
    process.exit(1);
}

// ============= INITIALIZARE OPENAI CU EMERGENT KEY =============
const openai = new OpenAI({
    apiKey: EMERGENT_LLM_KEY,
    baseURL: EMERGENT_BASE_URL
});

// ============= INITIALIZARE DISCORD BOT =============
const client = new Client({
    intents: [
        GatewayIntentBits.Guilds,
        GatewayIntentBits.GuildMessages,
        GatewayIntentBits.MessageContent,
        GatewayIntentBits.DirectMessages
    ]
});

// ============= STOCARE REGULAMENT =============
let regulament = {
    text: '',
    loaded: false,
    uploadedBy: null,
    uploadedAt: null
};

// Stocare conversații active
const activeConversations = new Map();

// ============= DEFINIRE SLASH COMMANDS =============
const commands = [
    new SlashCommandBuilder()
        .setName('aiassistant')
        .setDescription('🤖 Pornește conversația cu asistentul AI fplayt'),
    
    new SlashCommandBuilder()
        .setName('upload_regulament')
        .setDescription('📋 Încarcă PDF cu regulamentul')
        .addAttachmentOption(option =>
            option.setName('pdf')
                .setDescription('Fișierul PDF cu regulamentul')
                .setRequired(true)
        ),
    
    new SlashCommandBuilder()
        .setName('status')
        .setDescription('📊 Verifică statusul regulamentului'),
    
    new SlashCommandBuilder()
        .setName('stop')
        .setDescription('🛑 Oprește conversația cu asistentul'),
    
    new SlashCommandBuilder()
        .setName('help')
        .setDescription('❓ Ajutor despre comenzi')
];

// ============= ÎNREGISTRARE SLASH COMMANDS =============
async function registerCommands() {
    try {
        if (!CLIENT_ID) {
            console.log('⚠️ CLIENT_ID lipsește - slash commands nu vor fi înregistrate');
            return;
        }

        console.log('🔄 Înregistrez slash commands...');
        const rest = new REST({ version: '10' }).setToken(DISCORD_TOKEN);
        
        await rest.put(
            Routes.applicationCommands(CLIENT_ID),
            { body: commands }
        );
        
        console.log('✅ Slash commands înregistrate cu succes!');
    } catch (error) {
        console.error('❌ Eroare la înregistrarea comenzilor:', error);
    }
}

// Încarcă regulamentul din fișier la pornire
async function loadRegulamentFromFile() {
    try {
        const data = await fs.readFile('./regulament.json', 'utf-8');
        const saved = JSON.parse(data);
        regulament = saved;
        console.log('✅ Regulament încărcat din fișier! (încărcat la: ' + regulament.uploadedAt + ')');
    } catch (error) {
        console.log('ℹ️ Niciun regulament salvat găsit. Așteaptă încărcarea unui PDF...');
    }
}

// Salvează regulamentul în fișier
async function saveRegulamentToFile() {
    try {
        await fs.writeFile('./regulament.json', JSON.stringify(regulament, null, 2));
        console.log('✅ Regulament salvat în fișier!');
    } catch (error) {
        console.error('❌ Eroare la salvarea regulamentului:', error);
    }
}

// ============= PROCESARE PDF =============
async function processPDF(url) {
    try {
        console.log('📥 Descărcare PDF...');
        const response = await axios.get(url, { responseType: 'arraybuffer' });
        const buffer = Buffer.from(response.data);
        
        console.log('📖 Procesare PDF...');
        const data = await pdf(buffer);
        
        return {
            success: true,
            text: data.text,
            pages: data.numpages
        };
    } catch (error) {
        console.error('❌ Eroare la procesarea PDF:', error);
        return {
            success: false,
            error: error.message
        };
    }
}

// ============= ANALIZA IMAGINILOR CU GPT-4 VISION =============
async function analyzeImageWithVision(imageUrl) {
    try {
        console.log('👁️ Analizez imaginea cu GPT-4 Vision...');
        
        const response = await openai.chat.completions.create({
            model: 'gpt-4o',
            messages: [
                {
                    role: 'system',
                    content: 'Ești un asistent care extrage text din imagini cu întrebări. Extrage EXACT textul întrebării și toate variantele de răspuns (A, B, C, D). Fii foarte atent la detalii și nu omite nimic.'
                },
                {
                    role: 'user',
                    content: [
                        {
                            type: 'text',
                            text: 'Extrage textul complet din această imagine. Include întrebarea și TOATE variantele de răspuns (A, B, C, D). Formatează-le clar și corect. Nu omite niciun detaliu!'
                        },
                        {
                            type: 'image_url',
                            image_url: {
                                url: imageUrl,
                                detail: 'high'
                            }
                        }
                    ]
                }
            ],
            max_tokens: 1500,
            temperature: 0.1
        });

        const extractedText = response.choices[0].message.content;
        console.log('✅ Text extras din imagine:', extractedText);
        return extractedText;
    } catch (error) {
        console.error('❌ Eroare la analiza imaginii:', error);
        throw error;
    }
}

// ============= GĂSEȘTE RĂSPUNSUL ÎN REGULAMENT =============
async function findAnswerInRegulament(question) {
    try {
        console.log('🔍 Caut răspunsul în regulament...');
        
        if (!regulament.loaded || !regulament.text) {
            return '❌ Regulamentul nu este încărcat. Te rog să folosești comanda /upload_regulament pentru a încărca un PDF cu regulamentul.';
        }

        const response = await openai.chat.completions.create({
            model: 'gpt-5.1',
            messages: [
                {
                    role: 'system',
                    content: `Ești un asistent expert care răspunde la întrebări bazat STRICT pe regulamentul furnizat. 

REGULAMENTUL COMPLET:
${regulament.text}

INSTRUCȚIUNI IMPORTANTE:
1. Citește cu atenție întrebarea și TOATE variantele de răspuns (A, B, C, D)
2. Analizează regulamentul și caută informația exactă relevantă
3. Identifică răspunsul 100% CORECT din variantele date
4. Returnează răspunsul în următorul format:

**✅ Răspunsul corect este: [LITERA]**

**📖 Explicație:**
[Explicație scurtă și clară bazată pe regulament, cu citare din text dacă e posibil]

5. Dacă nu găsești informația în regulament, spune clar: "❌ Nu am găsit această informație în regulament"
6. Fii EXTREM de precis - viața și siguranța pot depinde de răspunsul corect!
7. Nu ghici niciodată - bazează-te DOAR pe regulament!`
                },
                {
                    role: 'user',
                    content: question
                }
            ],
            temperature: 0.1,
            max_tokens: 1000
        });

        const answer = response.choices[0].message.content;
        console.log('✅ Răspuns găsit:', answer);
        return answer;
    } catch (error) {
        console.error('❌ Eroare la căutarea răspunsului:', error);
        throw error;
    }
}

// ============= EVENT: BOT PORNIT =============
client.once('ready', async () => {
    console.log('');
    console.log('═══════════════════════════════════════');
    console.log('🤖 FPLAYT AI ASSISTANT - ONLINE! 🚀');
    console.log('═══════════════════════════════════════');
    console.log(`✅ Logat ca: ${client.user.tag}`);
    console.log(`📊 Servere conectate: ${client.guilds.cache.size}`);
    console.log('');
    console.log('📋 SLASH COMMANDS:');
    console.log('  /aiassistant - Pornește conversația');
    console.log('  /upload_regulament - Încarcă PDF');
    console.log('  /status - Verifică regulamentul');
    console.log('  /stop - Oprește conversația');
    console.log('  /help - Ajutor');
    console.log('');
    console.log('🌐 Perfect pentru skybots.tech hosting!');
    console.log('═══════════════════════════════════════');
    console.log('');
    
    // Înregistrează comenzile
    await registerCommands();
    
    // Încarcă regulamentul salvat
    await loadRegulamentFromFile();
});

// ============= EVENT: SLASH COMMANDS =============
client.on('interactionCreate', async (interaction) => {
    if (!interaction.isChatInputCommand()) return;

    const { commandName, user, channelId } = interaction;

    // ===== COMANDA: /aiassistant =====
    if (commandName === 'aiassistant') {
        // Activează conversația
        activeConversations.set(channelId, {
            userId: user.id,
            username: user.tag,
            startedAt: new Date()
        });

        const welcomeEmbed = new EmbedBuilder()
            .setColor(0x00ff00)
            .setTitle('🤖 Asistent AI fplayt - Activat!')
            .setDescription('Bună! Sunt asistentul tău AI pentru întrebări din regulament.')
            .addFields(
                {
                    name: '📸 Trimite o imagine',
                    value: 'Încarcă o poză cu întrebarea (cu variante A,B,C,D) și voi găsi răspunsul corect!',
                    inline: false
                },
                {
                    name: '💬 Sau scrie întrebarea',
                    value: 'Poți scrie direct întrebarea în chat și voi răspunde bazat pe regulament.',
                    inline: false
                },
                {
                    name: '🛑 Pentru a opri',
                    value: 'Folosește comanda `/stop` pentru a încheia conversația.',
                    inline: false
                }
            )
            .setFooter({ text: 'Powered by Emergent AI & OpenAI GPT-4' })
            .setTimestamp();

        if (!regulament.loaded) {
            welcomeEmbed.addFields({
                name: '⚠️ ATENȚIE',
                value: 'Regulamentul nu este încărcat! Folosește `/upload_regulament` pentru a încărca PDF-ul.',
                inline: false
            });
        }

        await interaction.reply({ embeds: [welcomeEmbed] });
        console.log(`✅ Conversație pornită de ${user.tag} în ${channelId}`);
    }

    // ===== COMANDA: /stop =====
    else if (commandName === 'stop') {
        if (activeConversations.has(channelId)) {
            activeConversations.delete(channelId);
            
            const stopEmbed = new EmbedBuilder()
                .setColor(0xff0000)
                .setTitle('🛑 Conversație Oprită')
                .setDescription('Am închis conversația. Folosește `/aiassistant` pentru a reporni când ai nevoie!')
                .setTimestamp();
            
            await interaction.reply({ embeds: [stopEmbed] });
            console.log(`🛑 Conversație oprită de ${user.tag} în ${channelId}`);
        } else {
            await interaction.reply({ content: '❌ Nu există nicio conversație activă în acest canal.', ephemeral: true });
        }
    }

    // ===== COMANDA: /help =====
    else if (commandName === 'help') {
        const helpEmbed = new EmbedBuilder()
            .setColor(0x0099ff)
            .setTitle('🤖 FPLAYT AI Assistant - Ghid Complet')
            .setDescription('Asistent AI pentru analiza întrebărilor din poze bazat pe regulament')
            .addFields(
                {
                    name: '🚀 /aiassistant',
                    value: 'Pornește conversația cu asistentul AI (ÎNCEPE AICI!)',
                    inline: false
                },
                {
                    name: '📋 /upload_regulament',
                    value: 'Încarcă un PDF cu regulamentul (o singură dată, se salvează permanent)',
                    inline: false
                },
                {
                    name: '📊 /status',
                    value: 'Verifică dacă regulamentul este încărcat și activ',
                    inline: false
                },
                {
                    name: '🛑 /stop',
                    value: 'Oprește conversația curentă cu asistentul',
                    inline: false
                },
                {
                    name: '❓ /help',
                    value: 'Afișează acest mesaj de ajutor',
                    inline: false
                },
                {
                    name: '💡 Cum funcționează?',
                    value: '**1️⃣** Folosește `/upload_regulament` și atașează PDF-ul (doar prima dată)\n**2️⃣** Pornește conversația cu `/aiassistant`\n**3️⃣** Trimite poze cu întrebări sau scrie întrebări\n**4️⃣** Primești răspunsul corect bazat pe regulament!',
                    inline: false
                }
            )
            .setFooter({ text: 'Optimizat pentru skybots.tech | Powered by Emergent AI' })
            .setTimestamp();
        
        await interaction.reply({ embeds: [helpEmbed] });
    }

    // ===== COMANDA: /status =====
    else if (commandName === 'status') {
        if (regulament.loaded) {
            const statusEmbed = new EmbedBuilder()
                .setColor(0x00ff00)
                .setTitle('✅ Regulament Încărcat și Activ')
                .addFields(
                    {
                        name: '📄 Status',
                        value: '🟢 Activ și gata de utilizare',
                        inline: true
                    },
                    {
                        name: '📏 Dimensiune',
                        value: `${regulament.text.length.toLocaleString()} caractere`,
                        inline: true
                    },
                    {
                        name: '📖 Pagini',
                        value: `${regulament.pages || 'N/A'} pagini`,
                        inline: true
                    },
                    {
                        name: '👤 Încărcat de',
                        value: regulament.uploadedBy || 'Necunoscut',
                        inline: true
                    },
                    {
                        name: '🕒 Data încărcării',
                        value: regulament.uploadedAt ? new Date(regulament.uploadedAt).toLocaleString('ro-RO') : 'Necunoscută',
                        inline: true
                    },
                    {
                        name: '💬 Conversații active',
                        value: `${activeConversations.size} conversații`,
                        inline: true
                    }
                )
                .setFooter({ text: 'Regulamentul este memorat permanent' })
                .setTimestamp();
            
            await interaction.reply({ embeds: [statusEmbed] });
        } else {
            const noRegulamentEmbed = new EmbedBuilder()
                .setColor(0xff0000)
                .setTitle('❌ Regulament Neîncărcat')
                .setDescription('Niciun regulament nu este încărcat momentan.')
                .addFields({
                    name: '📋 Ce trebuie să fac?',
                    value: 'Folosește comanda `/upload_regulament` și atașează fișierul PDF cu regulamentul.',
                    inline: false
                })
                .setTimestamp();
            
            await interaction.reply({ embeds: [noRegulamentEmbed] });
        }
    }

    // ===== COMANDA: /upload_regulament =====
    else if (commandName === 'upload_regulament') {
        await interaction.deferReply();

        try {
            const attachment = interaction.options.getAttachment('pdf');

            if (!attachment.name.toLowerCase().endsWith('.pdf')) {
                return interaction.editReply('❌ Te rog să încarci un fișier PDF valid!');
            }

            // Procesează PDF-ul
            const result = await processPDF(attachment.url);

            if (!result.success) {
                return interaction.editReply(`❌ Eroare la procesarea PDF-ului: ${result.error}`);
            }

            // Salvează regulamentul
            regulament = {
                text: result.text,
                loaded: true,
                uploadedBy: user.tag,
                uploadedAt: new Date().toISOString(),
                pages: result.pages
            };

            // Salvează în fișier
            await saveRegulamentToFile();

            const successEmbed = new EmbedBuilder()
                .setColor(0x00ff00)
                .setTitle('✅ Regulament Încărcat cu Succes!')
                .setDescription('PDF-ul a fost procesat și memorat permanent!')
                .addFields(
                    {
                        name: '📄 Fișier',
                        value: attachment.name,
                        inline: true
                    },
                    {
                        name: '📏 Pagini',
                        value: `${result.pages} pagini`,
                        inline: true
                    },
                    {
                        name: '📝 Caractere',
                        value: `${result.text.length.toLocaleString()} caractere`,
                        inline: true
                    },
                    {
                        name: '✨ Următorul pas',
                        value: 'Folosește `/aiassistant` pentru a începe să trimiți întrebări!',
                        inline: false
                    }
                )
                .setFooter({ text: 'Regulamentul este salvat și nu trebuie reîncărcat' })
                .setTimestamp();

            await interaction.editReply({ embeds: [successEmbed] });
            console.log('✅ Regulament încărcat de:', user.tag);
        } catch (error) {
            console.error('❌ Eroare:', error);
            await interaction.editReply('❌ A apărut o eroare la procesarea PDF-ului. Încearcă din nou!');
        }
    }
});

// ============= EVENT: MESAJE (pentru conversații active) =============
client.on('messageCreate', async (message) => {
    // Ignoră mesajele de la bots
    if (message.author.bot) return;

    // Verifică dacă există conversație activă în acest canal
    const conversation = activeConversations.get(message.channelId);
    if (!conversation) return;

    // ===== PROCESARE IMAGINI =====
    if (message.attachments.size > 0) {
        const imageAttachment = message.attachments.find(att => 
            att.contentType && att.contentType.startsWith('image/')
        );

        if (imageAttachment) {
            if (!regulament.loaded) {
                return message.reply('❌ Te rog să încarci mai întâi regulamentul cu `/upload_regulament`');
            }

            const processingMsg = await message.reply('⏳ Analizez imaginea cu AI... 🔍📸');

            try {
                // Pasul 1: Extrage textul din imagine
                const extractedQuestion = await analyzeImageWithVision(imageAttachment.url);

                // Pasul 2: Caută răspunsul în regulament
                const answer = await findAnswerInRegulament(extractedQuestion);

                // Construiește răspunsul
                const responseEmbed = new EmbedBuilder()
                    .setColor(0x00ff00)
                    .setTitle('✅ Răspuns Găsit!')
                    .addFields(
                        {
                            name: '📝 Întrebarea detectată din imagine',
                            value: extractedQuestion.substring(0, 1000) + (extractedQuestion.length > 1000 ? '...' : ''),
                            inline: false
                        },
                        {
                            name: '💡 Răspunsul bazat pe regulament',
                            value: answer,
                            inline: false
                        }
                    )
                    .setFooter({ text: `Solicitat de ${message.author.tag}` })
                    .setTimestamp();

                await processingMsg.edit({ content: null, embeds: [responseEmbed] });
                console.log('✅ Răspuns trimis pentru:', message.author.tag);
            } catch (error) {
                console.error('❌ Eroare la procesarea imaginii:', error);
                
                let errorMessage = '❌ A apărut o eroare la analiza imaginii.';
                
                if (error.message && error.message.includes('rate_limit')) {
                    errorMessage = '❌ Prea multe cereri. Te rog așteaptă 10 secunde și încearcă din nou.';
                } else if (error.message && error.message.includes('insufficient_quota')) {
                    errorMessage = '❌ Credite insuficiente. Contactează administratorul.';
                } else if (error.message) {
                    errorMessage = `❌ Eroare: ${error.message}`;
                }

                await processingMsg.edit(errorMessage);
            }

            return;
        }
    }

    // ===== RĂSPUNS LA ÎNTREBĂRI TEXT =====
    if (message.content.length > 5) {
        if (!regulament.loaded) {
            return message.reply('❌ Regulamentul nu este încărcat. Folosește `/upload_regulament` pentru a încărca PDF-ul.');
        }

        try {
            const thinkingMsg = await message.reply('🤔 Caut răspunsul în regulament...');
            const answer = await findAnswerInRegulament(message.content);
            
            const answerEmbed = new EmbedBuilder()
                .setColor(0x0099ff)
                .setTitle('💡 Răspuns')
                .setDescription(answer)
                .setFooter({ text: `Întrebare de la ${message.author.tag}` })
                .setTimestamp();
            
            await thinkingMsg.edit({ content: null, embeds: [answerEmbed] });
        } catch (error) {
            console.error('❌ Eroare:', error);
            message.reply('❌ A apărut o eroare la procesarea întrebării. Încearcă din nou!');
        }
    }
});

// ============= GESTIONARE ERORI =============
client.on('error', error => {
    console.error('❌ Eroare Discord:', error);
});

process.on('unhandledRejection', error => {
    console.error('❌ Eroare neprocesată:', error);
});

process.on('uncaughtException', error => {
    console.error('❌ Excepție neprocesată:', error);
});

// ============= PORNIRE BOT =============
console.log('🚀 Pornesc FPLAYT AI Assistant...');
console.log('🌐 Optimizat pentru skybots.tech hosting');
client.login(DISCORD_TOKEN);
